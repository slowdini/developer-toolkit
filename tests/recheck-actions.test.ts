import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ACTIONS,
  gitIn,
  movedBaseCheckout,
  type PullRequestCheckout,
  type RecheckState,
  reran,
  stubRecheckGh,
  THIS_RUN,
} from './helpers/recheck.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const MERGE = join(ACTIONS, 'merge-base-in', 'merge.sh')
const RECHECK = join(ACTIONS, 'recheck-pull-requests', 'recheck.sh')
const PUSHED = '2026-12-18T23:00:00Z'
const BEFORE = '2026-12-18T22:50:00Z'
const AFTER = '2026-12-18T23:00:20Z'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('merge-base-in', () => {
  function mergeBaseIn(checkout: PullRequestCheckout, env: Record<string, string> = {}) {
    return sandbox.run([MERGE], {
      cwd: checkout.dir,
      env: {
        EVENT_NAME: 'pull_request',
        BASE_REF: 'dev',
        HEAD_SHA: checkout.head,
        GITHUB_RUN_ATTEMPT: '2',
        ...env,
      },
    })
  }

  test('tests the pull request merged with its base as the base is now', async () => {
    const checkout = await movedBaseCheckout(sandbox)

    const result = await mergeBaseIn(checkout)

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain(
      `Checking ${checkout.head} merged with dev@${checkout.base}, attempt 2`,
    )
    expect(await gitIn(sandbox, checkout.dir, 'rev-parse', 'HEAD^1')).toBe(checkout.head)
    expect(await gitIn(sandbox, checkout.dir, 'rev-parse', 'HEAD^2')).toBe(checkout.base)
    expect(existsSync(join(checkout.dir, 'feature.txt'))).toBe(true)
    expect(existsSync(join(checkout.dir, 'other.txt'))).toBe(true)
  })

  test('works on a checkout of the whole history too', async () => {
    const checkout = await movedBaseCheckout(sandbox, { shallow: false })

    const result = await mergeBaseIn(checkout)

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(await gitIn(sandbox, checkout.dir, 'rev-parse', 'HEAD^2')).toBe(checkout.base)
  })

  test('fails with its own message when the pull request no longer merges cleanly', async () => {
    const checkout = await movedBaseCheckout(sandbox, { conflict: true })

    const result = await mergeBaseIn(checkout)

    expect(result.code).toBe(1)
    expect(result.stdout).toContain(
      `Checking ${checkout.head} merged with dev@${checkout.base}, attempt 2`,
    )
    expect(result.stdout).toContain('::error::')
    expect(result.stdout).toContain(`dev@${checkout.base}`)
  })

  test('leaves the checkout alone on a run that a push started', async () => {
    const checkout = await movedBaseCheckout(sandbox)

    const result = await mergeBaseIn(checkout, { EVENT_NAME: 'push', BASE_REF: '', HEAD_SHA: '' })

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(await gitIn(sandbox, checkout.dir, 'rev-parse', 'HEAD')).toBe(checkout.merge)
  })
})

describe('recheck-pull-requests', () => {
  async function recheck(state: Omit<RecheckState, 'pushedAt'>) {
    stubRecheckGh(sandbox, { pushedAt: PUSHED, ...state })
    sandbox.stub('sleep', 'exit 0')
    const summary = join(sandbox.root, 'summary.md')
    const result = await sandbox.run([RECHECK], {
      env: {
        GH_TOKEN: 'ghs_workflow',
        GITHUB_REPOSITORY: 'acme/widgets',
        GITHUB_RUN_ID: String(THIS_RUN),
        GITHUB_STEP_SUMMARY: summary,
        WORKFLOW: 'ci.yml',
        BASE: 'dev',
      },
    })
    return { ...result, summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '' }
  }

  function apiPaths(): string[] {
    return sandbox.calls('gh').map((call) => call.find((arg) => arg.startsWith('repos/')) ?? '')
  }

  test("re-runs each open pull request's latest run, and leaves forks alone", async () => {
    const result = await recheck({
      pulls: [
        { number: 1, sha: 'aaa111' },
        { number: 2, sha: 'bbb222' },
        { number: 3, sha: 'ccc333', repo: 'someone/widgets' },
      ],
      runs: {
        aaa111: [
          { id: 11, runNumber: 5, status: 'completed', startedAt: BEFORE },
          { id: 10, runNumber: 4, status: 'completed', startedAt: BEFORE },
        ],
        bbb222: [{ id: 21, runNumber: 7, status: 'completed', startedAt: BEFORE }],
        ccc333: [{ id: 31, runNumber: 8, status: 'completed', startedAt: BEFORE }],
      },
    })

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(reran(sandbox)).toEqual([11, 21])
    const pulls = apiPaths().find((path) => path.startsWith('repos/acme/widgets/pulls?'))
    expect(pulls).toContain('state=open')
    expect(pulls).toContain('base=dev')
    expect(apiPaths().some((path) => path.includes('ccc333'))).toBe(false)
    expect(result.summary).toContain('#1')
    expect(result.summary).toContain('#2')
    expect(result.summary).not.toContain('#3')
  })

  test('leaves a run alone that started after the push, as it already tests the new base', async () => {
    const result = await recheck({
      pulls: [{ number: 1, sha: 'aaa111' }],
      runs: { aaa111: [{ id: 11, runNumber: 5, status: 'in_progress', startedAt: AFTER }] },
    })

    expect(result.code).toBe(0)
    expect(reran(sandbox)).toEqual([])
    expect(apiPaths().some((path) => path.endsWith('/cancel'))).toBe(false)
    expect(result.summary).toContain('#1')
  })

  test('stops a run that is still testing the old base, then re-runs it', async () => {
    const result = await recheck({
      pulls: [{ number: 1, sha: 'aaa111' }],
      runs: {
        aaa111: [
          { id: 11, runNumber: 5, status: 'in_progress', startedAt: BEFORE, pollsToStop: 2 },
        ],
      },
    })

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(apiPaths()).toContain('repos/acme/widgets/actions/runs/11/cancel')
    expect(reran(sandbox)).toEqual([11])
  })

  test('gives up on a run that does not stop, and goes on to the next', async () => {
    const result = await recheck({
      pulls: [
        { number: 1, sha: 'aaa111' },
        { number: 2, sha: 'bbb222' },
      ],
      runs: {
        aaa111: [{ id: 11, runNumber: 5, status: 'queued', startedAt: BEFORE, neverStops: true }],
        bbb222: [{ id: 21, runNumber: 7, status: 'completed', startedAt: BEFORE }],
      },
    })

    expect(result.code).toBe(0)
    expect(reran(sandbox)).toEqual([21])
    expect(result.stdout).toContain('::warning::')
    expect(result.stdout).toContain('#1')
  })

  test('goes on past a pull request it cannot re-run', async () => {
    const result = await recheck({
      pulls: [
        { number: 1, sha: 'aaa111' },
        { number: 2, sha: 'bbb222' },
        { number: 3, sha: 'ccc333' },
        { number: 4, sha: 'ddd444' },
      ],
      runs: {
        aaa111: [
          { id: 11, runNumber: 5, status: 'completed', startedAt: BEFORE, refuseRerun: true },
        ],
        ccc333: 'error',
        ddd444: [{ id: 41, runNumber: 9, status: 'completed', startedAt: BEFORE }],
      },
    })

    expect(result.code).toBe(0)
    expect(reran(sandbox)).toEqual([41])
    const lines = result.stdout.split('\n')
    expect(lines.some((line) => line.startsWith('::warning::') && line.includes('#1'))).toBe(true)
    expect(lines.some((line) => line.startsWith('::notice::') && line.includes('#2'))).toBe(true)
    expect(lines.some((line) => line.startsWith('::warning::') && line.includes('#3'))).toBe(true)
    for (const number of ['#1', '#2', '#3', '#4']) expect(result.summary).toContain(number)
  })

  test('says so when no pull request is open', async () => {
    const result = await recheck({ pulls: [] })

    expect(result.code).toBe(0)
    expect(result.summary).toContain('No open pull requests into dev')
  })

  test('fails when it cannot list the pull requests', async () => {
    const result = await recheck({ listFails: true })

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('::error::')
  })
})
