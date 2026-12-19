import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { type Answer, at, githubRequests, REPO, type Routes, stubGitHub } from './helpers/github.ts'
import { MAINTAINER_SCRIPTS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const WATCH = join(MAINTAINER_SCRIPTS, 'release-watch')
const PULL = at('pulls/207')
const SHA = 'abcd'.repeat(10)
const open = {
  number: 207,
  title: 'Release v1.3.0',
  state: 'open',
  user: { login: 'owner' },
  head: { ref: 'dev', repo: { full_name: REPO } },
  base: { ref: 'main', repo: { full_name: REPO } },
  merged: false,
  merged_at: null,
  // GitHub can supply a test merge commit while the PR is still open.
  merge_commit_sha: '1'.repeat(40),
}
const closed = { ...open, state: 'closed' }
const merged = {
  ...closed,
  merged: true,
  merged_at: '2026-12-10T10:00:00Z',
  merge_commit_sha: SHA,
}

let sandbox: Sandbox
beforeEach(() => {
  sandbox = createSandbox()
  sandbox.stub('sleep', '')
})
afterEach(() => sandbox.cleanup())

// Only the previous release is visible and the version command needs a checkout.
const publishing: Routes = {
  [at('')]: { body: { full_name: REPO, default_branch: 'dev' } },
  [at('contents/.github/workflows/release.yml?ref=main')]: {
    text: '    - uses: ./actions/publish-release\n      with:\n        version-command: make version',
  },
  [at('git/matching-refs/tags/v')]: { body: [{ ref: 'refs/tags/v1.2.0' }] },
  [at('releases?per_page=100')]: { body: [{ tag_name: 'v1.2.0', draft: false, body: 'Fixes' }] },
  [at('compare/dev...main')]: { body: { files: [] } },
}

function watch(answer: Answer, args: string[] = [], routes: Routes = {}) {
  stubGitHub(sandbox, { [PULL]: answer, ...routes })
  return sandbox.run([WATCH, '--repo', REPO, '--version', '1.3.0', ...args, '207'], {
    env: { GH_TOKEN: 'ghs_testtoken' },
  })
}

describe('release-watch', () => {
  test('waits for the owner to merge and checks the intended release as the user', async () => {
    const result = await watch({ body: open, later: { body: merged } }, [], publishing)

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    const report = JSON.parse(result.stdout)
    expect(report).toMatchObject({
      event: 'merged',
      number: 207,
      merge_sha: SHA,
      repo: REPO,
      version: '1.3.0',
      tag: 'v1.3.0',
      workflow: 'release.yml',
    })
    expect(report.findings).toContainEqual(
      expect.objectContaining({ id: 'release-published', ok: false }),
    )
    expect(sandbox.calls('sleep')).toEqual([['60']])
    const reads = githubRequests(sandbox)
    expect(reads.slice(0, 2).map((r) => `GET ${r.path}`)).toEqual([PULL, PULL])
    expect(reads.every((r) => r.method === 'GET')).toBe(true)
    expect(reads.every((r) => r.asUser && !r.hadToken)).toBe(true)
  })

  test('a merge on the first read wins even at the deadline', async () => {
    const result = await watch({ body: merged }, ['--timeout', '0'], publishing)
    expect(JSON.parse(result.stdout).event).toBe('merged')
    expect(sandbox.calls('sleep')).toEqual([])
  })

  test('a failed check still identifies the confirmed merge', async () => {
    const result = await watch({ body: merged })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('merged')
    expect(result.stderr).toContain('release-check')
    expect(result.stdout).toBe('')
  })

  test('recovers from a missed read and stops on closure without checking any release', async () => {
    const result = await watch({ body: open, later: { status: 502, later: { body: closed } } }, [
      '--interval',
      '10',
    ])
    expect(JSON.parse(result.stdout).event).toBe('closed')
    expect(sandbox.calls('sleep')).toEqual([['10'], ['10']])
    expect(githubRequests(sandbox).every((r) => `${r.method} ${r.path}` === PULL)).toBe(true)
  })

  test('a timeout leaves the release alone', async () => {
    const result = await watch({ body: open }, ['--timeout', '0'])
    expect(JSON.parse(result.stdout).event).toBe('timeout')
    expect(sandbox.calls('sleep')).toEqual([])
    expect(githubRequests(sandbox)).toHaveLength(1)
  })

  test('watch off takes one reading and never polls an open PR', async () => {
    await sandbox.run(['git', 'config', '--global', 'agent-pr.watch', 'OFF'])
    const result = await watch({ body: open, later: { body: merged } })
    expect(JSON.parse(result.stdout).event).toBe('disabled')
    expect(githubRequests(sandbox)).toHaveLength(1)
    expect(sandbox.calls('sleep')).toEqual([])
  })

  test('watch off still checks a release that already merged', async () => {
    await sandbox.run(['git', 'config', '--global', 'agent-pr.watch', 'off'])
    const result = await watch({ body: merged }, [], publishing)
    expect(JSON.parse(result.stdout).event).toBe('merged')
    expect(sandbox.calls('sleep')).toEqual([])
  })

  test('an ambiguous response cannot start verification', async () => {
    const result = await watch({ text: `${JSON.stringify(open)}\n${JSON.stringify(closed)}` })
    expect(result.code).toBe(1)
    expect(githubRequests(sandbox)).toHaveLength(1)
    expect(result.stderr).not.toContain('merged at')
  })

  test.each([
    { head: { ref: 'dev', repo: { full_name: 'fork/widgets' } } },
    { head: { ...open.head, ref: 'hotfix' } },
    { base: { ...open.base, ref: 'dev' } },
    { number: 208 },
    { state: 'unknown' },
    { merge_commit_sha: null },
  ])('refuses an unrelated or incomplete merge %j', async (fields) => {
    const result = await watch({ body: { ...merged, ...fields } }, ['--timeout', '0'])
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(githubRequests(sandbox)).toHaveLength(1)
  })

  test('stops on a first read failure and bounds retries after a good read', async () => {
    const missing = await watch({ status: 404 })
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('404')
    expect(sandbox.calls('sleep')).toEqual([])
    const lost = await watch({ body: open, later: { status: 502 } })
    expect(lost.code).toBe(1)
    expect(lost.stdout).toBe('')
    expect(sandbox.calls('sleep')).toHaveLength(5)
  })

  test.each([
    [['--repo', '../wrong', '--version', '1.3.0', '207']],
    [['--repo', REPO, '--version', 'v1.3.0', '207']],
    [['--repo', REPO, '--version', '1.3.0', '0']],
    [['--repo', REPO, '--version', '1.3.0', '--interval', '0', '207']],
    [['--repo', REPO, '--version', '1.3.0', '--timeout', '-1', '207']],
    [['--repo', REPO, '207']],
  ])('rejects %j before reading GitHub', async (args) => {
    const result = await sandbox.run([WATCH, ...args])
    expect(result.code).toBe(1)
    expect(sandbox.calls('gh')).toEqual([])
  })
})
