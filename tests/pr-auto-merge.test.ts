import { afterEach, beforeEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { BOT, initRepo } from './helpers/bot.ts'
import { type Answer, githubRequests, REPO, rulesAt, stubGitHub } from './helpers/github.ts'
import { mergeCheckRoutes, pullRequestAnswer } from './helpers/merge-check.ts'
import { DEV_SCRIPTS } from './helpers/plugins.ts'
import { autoMergeRepo, autoMergeView, enabled, requested } from './helpers/pr-auto-merge.ts'
import { HEAD, looks, NUMBER } from './helpers/pull-request.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox
let cwd: string
beforeEach(async () => {
  sandbox = createSandbox()
  cwd = await autoMergeRepo(sandbox)
})
afterEach(() => sandbox.cleanup())

function run(args = ['existing', String(NUMBER), HEAD], env = {}) {
  return sandbox.run([join(DEV_SCRIPTS, 'pr-open'), ...args], { cwd, env })
}

function writes() {
  return githubRequests(sandbox).filter((r) => /mutation\b/.test(r.body))
}

async function result(answer: Answer) {
  stubGitHub(sandbox, { 'POST graphql': answer })
  const r = await run()
  expect(r.code).toBe(0)
  return JSON.parse(r.stdout)
}

test('requests auto-merge as the author on the pushed head and confirms it on GitHub', async () => {
  const report = await result(looks(autoMergeView(), requested, enabled))
  expect(report.status).toBe('on')
  const calls = githubRequests(sandbox)
  expect(calls.every((r) => r.hadToken && !r.asUser && r.path === 'graphql')).toBe(true)
  expect(writes()).toHaveLength(1)
  const mutation = writes()[0]?.body
  expect(mutation).toContain('enablePullRequestAutoMerge')
  expect(mutation).toContain('expectedHeadOid:')
  expect(mutation).toContain(`head=${HEAD}`)
  expect(mutation).toContain('id=PR_test')
  expect(mutation).not.toMatch(/\bmergePullRequest\b|\benqueuePullRequest\b/)
  expect(JSON.stringify(report)).not.toContain(BOT.token)
})

test.each([
  ['already enabled', enabled, 'on'],
  ['draft', autoMergeView({ isDraft: true }), 'skipped'],
  ['different author', autoMergeView({ viewerDidAuthor: false }), 'skipped'],
  ['changed head', autoMergeView({ headRefOid: 'f'.repeat(40) }), 'unconfirmed'],
  ['approved', autoMergeView({ reviewDecision: 'APPROVED' }), 'skipped'],
  ['changes requested', autoMergeView({ reviewDecision: 'CHANGES_REQUESTED' }), 'skipped'],
  ['closed', autoMergeView({ state: 'CLOSED' }), 'closed'],
  ['merged', autoMergeView({ state: 'MERGED' }), 'merged'],
  ['read failure', { status: 403 }, 'unconfirmed'],
  ['no review field', autoMergeView({ reviewDecision: undefined }), 'unconfirmed'],
  ['no draft field', autoMergeView({ isDraft: undefined }), 'unconfirmed'],
  ['missing request field', autoMergeView({ autoMergeRequest: undefined }), 'unconfirmed'],
  ['unexpected viewer', autoMergeView({}, 'owner'), 'unconfirmed'],
  [
    'partial data',
    { body: { errors: [{ message: 'failed' }], ...(autoMergeView().body as object) } },
    'unconfirmed',
  ],
] as const)('makes no request for %s', async (_, answer, status) => {
  expect((await result(answer)).status).toBe(status)
  expect(writes()).toEqual([])
})

test.each([
  ['missing request', autoMergeView(), 'off'],
  ['failed verification', { status: 502 }, 'unconfirmed'],
  [
    'changed head',
    autoMergeView({ headRefOid: 'f'.repeat(40), autoMergeRequest: { enabledAt: 'now' } }),
    'unconfirmed',
  ],
  ['merged', autoMergeView({ state: 'MERGED' }), 'merged'],
  ['closed', autoMergeView({ state: 'CLOSED' }), 'closed'],
] as const)('checks the result even after success, %s', async (_, after, status) => {
  const report = await result(looks(autoMergeView(), requested, after))
  expect(report.status).toBe(status)
  expect(writes()).toHaveLength(1)
})

test('reports a refusal and reads back without retrying as the user', async () => {
  const refusal = { status: 403, body: { errors: [{ message: 'Auto-merge is disabled' }] } }
  const report = await result(looks(autoMergeView(), refusal, autoMergeView()))
  expect(report.status).toBe('off')
  expect(report.reason).toContain('Auto-merge is disabled')
  expect(writes()).toHaveLength(1)
  expect(githubRequests(sandbox).every((r) => r.hadToken && !r.asUser)).toBe(true)
})

test('never calls gh as the user or with the shim turned off', async () => {
  expect((await run(undefined, { DTK_GH_AS_USER: '1' })).code).not.toBe(0)
  cwd = await initRepo(sandbox, `https://github.com/${REPO}.git`, { name: 'personal' })
  expect((await run()).code).not.toBe(0)
  expect(sandbox.calls('gh')).toEqual([])
})

test('stops when the bot cannot authenticate', async () => {
  sandbox.stub('curl', 'exit 22')
  expect((await result(autoMergeView())).status).toBe('unconfirmed')
  expect(sandbox.calls('gh')).toEqual([])
})

test('requires an explicit PR number and a full commit id', async () => {
  for (const args of [
    [],
    ['41'],
    ['existing', '41', 'HEAD'],
    ['existing', '-1', HEAD],
    ['existing', '41', HEAD, 'extra'],
  ]) {
    expect((await run(args)).code).not.toBe(0)
  }
  expect(sandbox.calls('gh')).toEqual([])
})

test('respects the draft setting even for an existing ready PR', async () => {
  await sandbox.run(['git', 'config', 'agent-pr.draft', 'true'], { cwd })
  expect((await result(autoMergeView())).status).toBe('skipped')
  expect(sandbox.calls('gh')).toEqual([])
  stubGitHub(sandbox, { 'POST graphql': looks(autoMergeView(), requested, enabled) })
  expect(JSON.parse((await run(['--harness-ready', 'existing', '41', HEAD])).stdout).status).toBe(
    'on',
  )
})

test.each(['required', 'none', 'unknown', 'wrong base', 'changed head', 'unreadable'] as const)(
  'empty review decision uses merge-check with %s',
  async (rule) => {
    const routes = mergeCheckRoutes()
    const view = autoMergeView({
      reviewDecision: null,
      baseRefName: rule === 'wrong base' ? 'other' : 'dev',
    })
    const check = pullRequestAnswer()
    if (rule === 'changed head')
      check.text = JSON.stringify(check.body).replace(HEAD, 'd'.repeat(40))
    if (rule === 'none') routes[rulesAt('dev')] = { body: [] }
    if (rule === 'unknown') routes[rulesAt('dev')] = { status: 403 }
    routes['POST graphql'] = looks(
      view,
      rule === 'unreadable' ? { status: 403 } : check,
      requested,
      enabled,
    )
    stubGitHub(sandbox, routes)
    const r = await run()
    expect(r.code).toBe(0)
    const report = JSON.parse(r.stdout)
    expect(githubRequests(sandbox).some((r) => r.asUser && r.path === 'graphql')).toBe(true)
    if (rule === 'required') {
      expect(report.status).toBe('on')
      expect(writes()).toMatchObject([{ asUser: false, hadToken: true }])
    } else {
      expect(writes()).toHaveLength(0)
      expect(report.status).toBe(rule === 'none' ? 'skipped' : 'unconfirmed')
      if (rule === 'none') expect(report.reason).toContain('no approval')
    }
  },
)
