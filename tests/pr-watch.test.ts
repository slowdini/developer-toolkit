import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { SCRIPTS } from './helpers/bot.ts'
import { type Answer, githubRequests, REPO, stubGitHub } from './helpers/github.ts'
import {
  at,
  BOT_LOGIN,
  check,
  comment,
  HEAD,
  looks,
  NUMBER,
  noSuchPullRequest,
  OWNER_LOGIN,
  pullRequest,
  repeated,
  review,
  status,
  URL,
} from './helpers/pull-request.ts'
import { createSandbox, type RunResult, type Sandbox } from './helpers/sandbox.ts'

const PR_WATCH = join(SCRIPTS, 'pr-watch')
const UNREACHABLE: Answer = { status: 502 }

interface Report {
  event: string
  number: number
  url: string
  head_oid: string
  is_draft: boolean
  review_decision: string
  merge_state: string
  auto_merge: boolean
  reviews_through: string | null
  review: { author: string; submitted_at: string } | null
  checks: {
    failed: Array<{ name: string; conclusion: string; required: boolean }>
    pending: string[]
  }
}

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
  // The script waits between looks. No test needs the wait.
  sandbox.stub('sleep', '')
})

afterEach(() => {
  sandbox.cleanup()
})

/** Watches the pull request that GitHub describes with `answer`. */
async function watch(answer: Answer, ...options: string[]): Promise<RunResult> {
  stubGitHub(sandbox, { 'POST graphql': answer })
  return sandbox.run([PR_WATCH, '--repo', REPO, ...options, String(NUMBER)])
}

function report(result: RunResult): Report {
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout)
}

/** The event of a watch that looks once and gives up: `timeout` when nothing needs doing. */
async function atOnce(answer: Answer, ...options: string[]): Promise<string> {
  return report(await watch(answer, '--timeout', '0', ...options)).event
}

const approvedState = { reviewDecision: 'APPROVED', reviews: [review('APPROVED', 5)] }
const requested = { reviewDecision: 'CHANGES_REQUESTED', mergeStateStatus: 'BLOCKED' }

describe('pr-watch', () => {
  describe('how it is called', () => {
    test.each([
      [['abc']],
      [['0']],
      [[]],
      [['41', '42']],
      [['--interval', 'soon', '41']],
      [['--timeout', '-1', '41']],
      [['--after', 'yesterday', '41']],
      [['--ignore', 'approved', '41']],
      [['--nonsense', '41']],
    ])('refuses %j without asking GitHub', async (args) => {
      const result = await sandbox.run([PR_WATCH, '--repo', REPO, ...args])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toStartWith('pr-watch: ')
      expect(sandbox.calls('gh')).toEqual([])
    })

    test('reads as the user, with one query for the pull request', async () => {
      await watch(pullRequest({ state: 'MERGED' }))

      const requests = githubRequests(sandbox)
      expect(requests).toHaveLength(1)
      expect(requests[0]?.asUser).toBe(true)
      expect(requests[0]?.hadToken).toBe(false)
      expect(`${requests[0]?.method} ${requests[0]?.path}`).toBe('POST graphql')
      const body = requests[0]?.body ?? ''
      expect(body).toContain('owner=acme\n')
      expect(body).toContain('name=widgets\n')
      expect(body).toContain(`number=${NUMBER}\n`)
      expect(body).toContain('query=')
      expect(body).not.toContain('mutation')
    })

    test('hands the owner and the name over as text, and the number as a number', async () => {
      await watch(pullRequest({ state: 'MERGED' }))

      const args = sandbox.calls('gh')[0] ?? []
      const flagOf = (field: string) => args[args.indexOf(field) - 1]
      expect(flagOf('owner=acme')).toBe('-f')
      expect(flagOf('name=widgets')).toBe('-f')
      expect(flagOf(`number=${NUMBER}`)).toBe('-F')
    })

    test('says so when the repository has no such pull request', async () => {
      const result = await watch(noSuchPullRequest())

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain(`no pull request ${NUMBER}`)
    })

    test("gives up at once when the first look can't read GitHub", async () => {
      const result = await watch(UNREACHABLE)

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toStartWith('pr-watch: ')
      expect(githubRequests(sandbox)).toHaveLength(1)
    })
  })

  describe('what it prints', () => {
    test('one object that describes the pull request', async () => {
      const result = await watch(
        pullRequest({
          ...requested,
          reviews: [review('CHANGES_REQUESTED', 5)],
          checks: [
            check('Checks', 'FAILURE', true),
            check('Lint', null),
            status('deploy', 'SUCCESS'),
          ],
          rollup: 'FAILURE',
        }),
      )

      expect(report(result)).toEqual({
        event: 'changes-requested',
        number: NUMBER,
        url: URL,
        head_oid: HEAD,
        is_draft: false,
        review_decision: 'CHANGES_REQUESTED',
        merge_state: 'BLOCKED',
        auto_merge: true,
        reviews_through: at(5),
        review: { author: OWNER_LOGIN, submitted_at: at(5) },
        checks: {
          failed: [{ name: 'Checks', conclusion: 'FAILURE', required: true }],
          pending: ['Lint'],
        },
      })
    })

    test('says when auto-merge is off and when the pull request is a draft', async () => {
      const result = report(
        await watch(pullRequest({ autoMerge: false, isDraft: true }), '--timeout', '0'),
      )

      expect(result.auto_merge).toBe(false)
      expect(result.is_draft).toBe(true)
      expect(result.review).toBeNull()
      expect(result.reviews_through).toBeNull()
    })
  })

  describe('merged and closed', () => {
    test('a merged pull request is `merged`, whatever else GitHub says about it', async () => {
      const merged = pullRequest({
        state: 'MERGED',
        mergeable: 'UNKNOWN',
        mergeStateStatus: 'UNKNOWN',
        ...approvedState,
      })

      expect(report(await watch(merged)).event).toBe('merged')
    })

    test('a pull request closed without merging is `closed`', async () => {
      expect(report(await watch(pullRequest({ state: 'CLOSED' }))).event).toBe('closed')
    })
  })

  describe('requested changes', () => {
    test('a request nobody answered is `changes-requested`', async () => {
      const result = report(
        await watch(pullRequest({ ...requested, reviews: [review('CHANGES_REQUESTED', 5)] })),
      )

      expect(result.event).toBe('changes-requested')
      expect(result.review).toEqual({ author: OWNER_LOGIN, submitted_at: at(5) })
    })

    test("the author's later comment answers it", async () => {
      const answered = pullRequest({
        ...requested,
        reviews: [review('CHANGES_REQUESTED', 5)],
        comments: [comment(9)],
      })

      expect(await atOnce(answered)).toBe('timeout')
    })

    test("the author's later reply in a thread answers it", async () => {
      const answered = pullRequest({
        ...requested,
        reviews: [review('CHANGES_REQUESTED', 5), review('COMMENTED', 9, BOT_LOGIN)],
      })

      expect(await atOnce(answered)).toBe('timeout')
    })

    test("someone else's later comment doesn't answer it", async () => {
      const unanswered = pullRequest({
        ...requested,
        reviews: [review('CHANGES_REQUESTED', 5)],
        comments: [comment(9, 'passer-by')],
      })

      expect(await atOnce(unanswered)).toBe('changes-requested')
    })

    test('a second request after the answer fires again', async () => {
      const again = pullRequest({
        ...requested,
        reviews: [
          review('CHANGES_REQUESTED', 5),
          review('COMMENTED', 9, BOT_LOGIN),
          review('CHANGES_REQUESTED', 12),
        ],
      })

      const result = report(await watch(again))
      expect(result.event).toBe('changes-requested')
      expect(result.review?.submitted_at).toBe(at(12))
      expect(result.reviews_through).toBe(at(12))
    })

    test('--after keeps quiet about a request up to that time', async () => {
      const seen = pullRequest({ ...requested, reviews: [review('CHANGES_REQUESTED', 5)] })

      expect(await atOnce(seen, '--after', at(5))).toBe('timeout')
    })

    test("--after fires for a newer request that the author's later replies would hide", async () => {
      const hidden = pullRequest({
        ...requested,
        reviews: [
          review('CHANGES_REQUESTED', 5),
          review('CHANGES_REQUESTED', 12),
          review('COMMENTED', 15, BOT_LOGIN),
        ],
        comments: [comment(16)],
      })

      expect(await atOnce(hidden)).toBe('timeout')
      expect(await atOnce(hidden, '--after', at(5))).toBe('changes-requested')
    })

    test('a request its author replaced with an approval is not one', async () => {
      const replaced = pullRequest({
        reviewDecision: 'APPROVED',
        reviews: [review('CHANGES_REQUESTED', 5), review('APPROVED', 12)],
      })

      expect(report(await watch(replaced)).event).toBe('approved')
    })

    test('a dismissed request is not one', async () => {
      const dismissed = pullRequest({ reviews: [review('DISMISSED', 5)] })

      expect(await atOnce(dismissed)).toBe('timeout')
    })

    test("the owner's unsubmitted review is not one, and has no time to count", async () => {
      const pending = pullRequest({ reviews: [review('PENDING', null)] })

      const result = report(await watch(pending, '--timeout', '0'))
      expect(result.event).toBe('timeout')
      expect(result.reviews_through).toBeNull()
    })

    test('a request from someone who may not write to the repository is not one', async () => {
      const stranger = pullRequest({
        reviews: [review('CHANGES_REQUESTED', 5, 'passer-by')],
        opinionated: [],
      })

      expect(await atOnce(stranger)).toBe('timeout')
    })

    test('a comment and a review that only comments never end the watch', async () => {
      const comments = pullRequest({
        reviews: [review('COMMENTED', 5)],
        comments: [comment(6, OWNER_LOGIN)],
      })

      const result = report(await watch(comments, '--timeout', '0'))
      expect(result.event).toBe('timeout')
      expect(result.reviews_through).toBe(at(5))
    })

    test('a review without an author is read like any other', async () => {
      const ghost = pullRequest({
        reviews: [{ state: 'COMMENTED', submittedAt: at(5), author: null }],
        comments: [{ createdAt: at(6), author: null }],
      })

      expect(await atOnce(ghost)).toBe('timeout')
    })
  })

  describe('conflicts and a branch that is behind', () => {
    test('a conflict with the base is `conflict`', async () => {
      const conflicted = pullRequest({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })

      expect(report(await watch(conflicted)).event).toBe('conflict')
    })

    test('a branch the rules want up to date is `behind`', async () => {
      expect(report(await watch(pullRequest({ mergeStateStatus: 'BEHIND' }))).event).toBe('behind')
    })

    test("a state GitHub hasn't worked out yet is looked at again", async () => {
      const unknown = pullRequest({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })
      const conflicted = pullRequest({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })

      expect(report(await watch(looks(unknown, conflicted))).event).toBe('conflict')
      expect(githubRequests(sandbox)).toHaveLength(2)
    })
  })

  describe('checks', () => {
    test.each(['SUCCESS', 'NEUTRAL', 'SKIPPED'])(
      'a check that ended %s passes',
      async (conclusion) => {
        const passing = pullRequest({ checks: [check('Checks', conclusion, true)] })

        const result = report(await watch(passing, '--timeout', '0'))
        expect(result.event).toBe('timeout')
        expect(result.checks).toEqual({ failed: [], pending: [] })
      },
    )

    test.each(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'])(
      'a check that ended %s failed',
      async (conclusion) => {
        const failing = pullRequest({
          checks: [check('Checks', conclusion, true)],
          rollup: 'FAILURE',
        })

        const result = report(await watch(failing))
        expect(result.event).toBe('checks-failed')
        expect(result.checks.failed).toEqual([{ name: 'Checks', conclusion, required: true }])
      },
    )

    test.each(['FAILURE', 'ERROR'])('a commit status of %s failed', async (state) => {
      const failing = pullRequest({ checks: [status('deploy', state)], rollup: 'FAILURE' })

      const result = report(await watch(failing))
      expect(result.event).toBe('checks-failed')
      expect(result.checks.failed).toEqual([{ name: 'deploy', conclusion: state, required: false }])
    })

    test.each(['PENDING', 'EXPECTED'])('a commit status of %s is still running', async (state) => {
      const running = pullRequest({ checks: [status('deploy', state)], rollup: 'PENDING' })

      const result = report(await watch(running, '--timeout', '0'))
      expect(result.event).toBe('timeout')
      expect(result.checks.pending).toEqual(['deploy'])
    })

    test('a failed required check ends the watch while others run', async () => {
      const failing = pullRequest({
        checks: [check('Checks', 'FAILURE', true), check('Lint', null)],
        rollup: 'FAILURE',
      })

      expect(report(await watch(failing)).event).toBe('checks-failed')
    })

    test('a failed check nothing requires waits for the others to finish', async () => {
      const running = pullRequest({
        checks: [check('Lint', 'FAILURE'), check('Checks', null, true)],
        rollup: 'FAILURE',
      })
      const finished = pullRequest({
        checks: [check('Lint', 'FAILURE'), check('Checks', 'SUCCESS', true)],
        rollup: 'FAILURE',
      })

      const result = report(await watch(looks(running, finished)))
      expect(result.event).toBe('checks-failed')
      expect(result.checks.failed.map((one) => one.name)).toEqual(['Lint'])
      expect(githubRequests(sandbox)).toHaveLength(2)
    })

    test('a commit with no checks at all has nothing failed and nothing running', async () => {
      const result = report(await watch(pullRequest({ checks: null }), '--timeout', '0'))

      expect(result.event).toBe('timeout')
      expect(result.checks).toEqual({ failed: [], pending: [] })
    })

    test("with more checks than one page holds, GitHub's own summary decides", async () => {
      const page = [check('Checks', 'SUCCESS', true)]
      const failing = pullRequest({ checks: page, rollup: 'FAILURE', moreChecks: true })
      const running = pullRequest({
        ...approvedState,
        checks: page,
        rollup: 'PENDING',
        moreChecks: true,
      })

      expect(await atOnce(failing)).toBe('checks-failed')
      expect(await atOnce(running)).toBe('timeout')
    })
  })

  describe('approved', () => {
    test('an approval is `approved` once two looks in a row have seen it', async () => {
      const result = report(await watch(pullRequest(approvedState)))

      expect(result.event).toBe('approved')
      expect(result.review_decision).toBe('APPROVED')
      expect(githubRequests(sandbox)).toHaveLength(2)
    })

    test('a pull request that merges right after its approval is `merged`', async () => {
      const merged = pullRequest({ ...approvedState, state: 'MERGED' })

      expect(report(await watch(looks(pullRequest(approvedState), merged))).event).toBe('merged')
    })

    test('an approval with a check still running keeps the watch going', async () => {
      const running = pullRequest({
        ...approvedState,
        checks: [check('Checks', null, true)],
        rollup: 'PENDING',
      })
      const failed = pullRequest({
        ...approvedState,
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      const result = report(await watch(repeated(running, 3, failed)))
      expect(result.event).toBe('checks-failed')
      expect(result.review_decision).toBe('APPROVED')
      expect(githubRequests(sandbox)).toHaveLength(4)
    })

    test('an approval seen once counts when the time is up', async () => {
      expect(await atOnce(pullRequest(approvedState))).toBe('approved')
    })
  })

  describe('which event wins', () => {
    test('requested changes come before a conflict and a failed check', async () => {
      const everything = pullRequest({
        ...requested,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        reviews: [review('CHANGES_REQUESTED', 5)],
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      expect(report(await watch(everything)).event).toBe('changes-requested')
    })

    test('a conflict comes before a failed check', async () => {
      const both = pullRequest({
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      expect(report(await watch(both)).event).toBe('conflict')
    })

    test.each([
      ['conflict', { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }],
      ['behind', { mergeStateStatus: 'BEHIND' }],
      ['checks-failed', { checks: [check('Checks', 'FAILURE', true)], rollup: 'FAILURE' }],
    ])('an approved pull request that is stuck is `%s`, not `approved`', async (event, stuck) => {
      const result = report(await watch(pullRequest({ ...approvedState, ...stuck })))

      expect(result.event).toBe(event)
      expect(result.review_decision).toBe('APPROVED')
    })
  })

  describe('the loop', () => {
    test('waits --interval seconds between looks', async () => {
      const waiting = pullRequest()
      const merged = pullRequest({ state: 'MERGED' })

      const result = await watch(repeated(waiting, 2, merged), '--interval', '7')

      expect(report(result).event).toBe('merged')
      expect(githubRequests(sandbox)).toHaveLength(3)
      expect(sandbox.calls('sleep')).toEqual([['7'], ['7']])
    })

    test('waits a minute between looks unless told otherwise', async () => {
      await watch(looks(pullRequest(), pullRequest({ state: 'MERGED' })))

      expect(sandbox.calls('sleep')).toEqual([['60']])
    })

    test('--timeout 0 looks once and prints `timeout` when nothing needs doing', async () => {
      const result = report(await watch(pullRequest(), '--timeout', '0'))

      expect(result.event).toBe('timeout')
      expect(result.url).toBe(URL)
      expect(githubRequests(sandbox)).toHaveLength(1)
      expect(sandbox.calls('sleep')).toEqual([])
    })

    test('an event beats the timeout', async () => {
      expect(await atOnce(pullRequest({ state: 'MERGED' }))).toBe('merged')
    })

    test('looks again after a look that failed', async () => {
      const merged = pullRequest({ state: 'MERGED' })

      const result = await watch(looks(pullRequest(), repeated(UNREACHABLE, 4, merged)))

      expect(report(result).event).toBe('merged')
      expect(githubRequests(sandbox)).toHaveLength(6)
    })

    test('gives up after five failed looks in a row', async () => {
      const result = await watch(looks(pullRequest(), UNREACHABLE))

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('5 times in a row')
      expect(githubRequests(sandbox)).toHaveLength(6)
    })

    test("an answer that isn't a pull request counts as a failed look", async () => {
      const result = await watch(looks(pullRequest(), { text: 'not json' }))

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(githubRequests(sandbox)).toHaveLength(6)
    })

    test('--ignore leaves an event out, and the ones after it still count', async () => {
      const failing = pullRequest({
        ...approvedState,
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      const result = report(await watch(failing, '--ignore', 'checks-failed'))
      expect(result.event).toBe('approved')
      expect(result.checks.failed).toHaveLength(1)
    })

    test('--ignore can be given more than once', async () => {
      const stuck = pullRequest({
        ...requested,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        reviews: [review('CHANGES_REQUESTED', 5)],
      })

      expect(await atOnce(stuck, '--ignore', 'changes-requested')).toBe('conflict')
      expect(await atOnce(stuck, '--ignore', 'changes-requested', '--ignore', 'conflict')).toBe(
        'timeout',
      )
    })
  })
})
