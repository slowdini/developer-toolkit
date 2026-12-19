import { afterEach, beforeEach, expect, test } from 'bun:test'
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT } from './helpers/bot.ts'
import { type Answer, githubRequests, REPO, stubGitHub } from './helpers/github.ts'
import { DEV_SCRIPTS } from './helpers/plugins.ts'
import { autoMergeRepo, autoMergeView, requested } from './helpers/pr-auto-merge.ts'
import { HEAD, looks, URL } from './helpers/pull-request.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox
let cwd: string
let head: string
const title = 'Fix "retry" $limits'
const body = 'review notes.md'
const program = join(DEV_SCRIPTS, 'pr-open')

beforeEach(async () => {
  sandbox = createSandbox()
  cwd = await autoMergeRepo(sandbox)
  await sandbox.run(['git', 'switch', '-qc', 'fix-retry'], { cwd })
  await sandbox.run(['git', 'commit', '--allow-empty', '-qm', 'fix: retry'], { cwd })
  head = (await sandbox.run(['git', 'rev-parse', 'HEAD'], { cwd })).stdout.trim()
  expect(head).toHaveLength(40)
  writeFileSync(join(cwd, body), 'Ready for review')
})
afterEach(() => sandbox.cleanup())

function create(answer: Answer, creation = `echo '${URL}'`, sha = head) {
  stubGitHub(sandbox, { 'POST graphql': answer })
  renameSync(join(sandbox.bin, 'gh'), join(sandbox.bin, 'stub-api'))
  sandbox.stub(
    'gh',
    `
if [ "$1 $2" = "pr create" ]; then
  [ "$GH_TOKEN" = "${BOT.token}" ] && [ -z "$DTK_GH_AS_USER" ] || exit 97
  ${creation}
  exit 0
fi
exec stub-api "$@"`,
  )
  return sandbox.run([program, 'create', sha, 'dev', title, body], { cwd })
}

test('one bot call creates a ready PR on the pushed branch, requests auto-merge and verifies it', async () => {
  const view = autoMergeView({ headRefOid: head })
  const on = autoMergeView({ headRefOid: head, autoMergeRequest: { enabledAt: 'now' } })
  const r = await create(looks(view, requested, on))
  expect(r.code).toBe(0)
  expect(JSON.parse(r.stdout)).toMatchObject({ number: 41, url: URL, status: 'on' })
  expect(sandbox.calls('gh').filter((args) => args[0] === 'pr')).toEqual([
    [
      'pr',
      'create',
      '--repo',
      REPO,
      '--base',
      'dev',
      '--head',
      'fix-retry',
      '--title',
      title,
      '--body-file',
      body,
    ],
  ])
  expect(githubRequests(sandbox).map((r) => r.body.split('query=')[1]?.split('(')[0])).toEqual([
    'query',
    'mutation',
    'query',
  ])
  expect(githubRequests(sandbox).find((r) => r.body.includes('mutation'))?.body).toContain(
    `head=${head}`,
  )
})

test('keeps the URL and explains a refusal so the agent can watch the open PR', async () => {
  const view = autoMergeView({ headRefOid: head })
  const r = await create(
    looks(view, { status: 403, body: { errors: [{ message: 'Auto-merge is disabled' }] } }, view),
  )
  expect(r.code).toBe(0)
  expect(JSON.parse(r.stdout)).toMatchObject({
    url: URL,
    status: 'off',
    reason: 'Auto-merge is disabled',
  })
})

test.each([
  ['head changed', {}, 'unconfirmed'],
  ['other base', { baseRefName: 'main' }, 'unconfirmed'],
  ['draft', { isDraft: true }, 'skipped'],
  ['no read', {}, 'unconfirmed'],
] as const)(
  'never retries creation or writes to a different PR when %s',
  async (kind, fields, status) => {
    const answer =
      kind === 'no read'
        ? { status: 500 }
        : autoMergeView({ headRefOid: kind === 'head changed' ? HEAD : head, ...fields })
    const r = await create(answer)
    expect(JSON.parse(r.stdout)).toMatchObject({ url: URL, status })
    expect(sandbox.calls('gh').filter((args) => args[0] === 'pr')).toHaveLength(1)
    expect(githubRequests(sandbox).some((r) => r.body.includes('mutation'))).toBe(false)
  },
)

test.each([
  'exit 1',
  'echo https://github.com/acme/other/pull/41',
  'echo invalid',
  `echo '${URL}'; exit 1`,
])('stops on uncertain creation (%s)', async (command) => {
  const r = await create(autoMergeView({ headRefOid: head }), command)
  expect(r.code).not.toBe(0)
  expect(r.stderr).toContain('before retrying')
  expect(githubRequests(sandbox)).toEqual([])
})

test('refuses a different local commit before creation', async () => {
  const r = await create(autoMergeView(), undefined, HEAD)
  expect(r.code).not.toBe(0)
  expect(sandbox.calls('gh')).toEqual([])
})

test('does not open a ready PR when the policy says draft', async () => {
  await sandbox.run(['git', 'config', 'agent-pr.draft', 'true'], { cwd })
  const r = await create(autoMergeView())
  expect(r.code).not.toBe(0)
  expect(sandbox.calls('gh')).toEqual([])
})
