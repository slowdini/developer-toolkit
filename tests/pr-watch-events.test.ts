import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { githubRequests } from './helpers/github.ts'
import {
  approvedState,
  atOnce,
  baseRun,
  comparison,
  FIXED_BASE,
  failingChecks,
  greenBase,
  redBase,
  report,
  requested,
  watch,
  watchSandbox,
  watchWith,
} from './helpers/pr-watch.ts'
import {
  at,
  BASE,
  BOT_LOGIN,
  botReview,
  type Comment,
  check,
  comment,
  looks,
  OWNER_LOGIN,
  pullRequest,
  REVIEW_BOT_LOGIN,
  repeated,
  review,
  run,
  status,
} from './helpers/pull-request.ts'
import type { Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox

async function git(...args: string[]): Promise<void> {
  const result = await sandbox.run(['git', ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
}

/** A conversation comment from a GitHub App, which GraphQL names without `[bot]`. */
function botComment(minutes: number, login: string): Comment {
  return { ...comment(minutes, login), author: { login, __typename: 'Bot' } }
}

beforeEach(() => {
  sandbox = watchSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('what pr-watch makes of a look', () => {
  describe('merged and closed', () => {
    test('a merged pull request is `merged`, whatever else GitHub says about it', async () => {
      const merged = pullRequest({
        state: 'MERGED',
        mergeable: 'UNKNOWN',
        mergeStateStatus: 'UNKNOWN',
        ...approvedState,
      })

      expect(report(await watch(sandbox, merged)).event).toBe('merged')
    })

    test('a pull request closed without merging is `closed`', async () => {
      expect(report(await watch(sandbox, pullRequest({ state: 'CLOSED' }))).event).toBe('closed')
    })
  })

  describe('requested changes', () => {
    test('a request nobody answered is `changes-requested`', async () => {
      const result = report(
        await watch(
          sandbox,
          pullRequest({ ...requested, reviews: [review('CHANGES_REQUESTED', 5)] }),
        ),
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

      expect(await atOnce(sandbox, answered)).toBe('timeout')
    })

    test("the author's later reply in a thread answers it", async () => {
      const answered = pullRequest({
        ...requested,
        reviews: [review('CHANGES_REQUESTED', 5), review('COMMENTED', 9, BOT_LOGIN)],
      })

      expect(await atOnce(sandbox, answered)).toBe('timeout')
    })

    test("someone else's later comment doesn't answer it", async () => {
      const unanswered = pullRequest({
        ...requested,
        reviews: [review('CHANGES_REQUESTED', 5)],
        comments: [comment(9, 'passer-by')],
      })

      expect(await atOnce(sandbox, unanswered)).toBe('changes-requested')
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

      const result = report(await watch(sandbox, again))
      expect(result.event).toBe('changes-requested')
      expect(result.review?.submitted_at).toBe(at(12))
      expect(result.comments_through).toBe(at(12))
    })

    test('--after keeps quiet about a request up to that time', async () => {
      const seen = pullRequest({ ...requested, reviews: [review('CHANGES_REQUESTED', 5)] })

      expect(await atOnce(sandbox, seen, '--after', at(5))).toBe('timeout')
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

      expect(await atOnce(sandbox, hidden)).toBe('timeout')
      expect(await atOnce(sandbox, hidden, '--after', at(5))).toBe('changes-requested')
    })

    test('a request its author replaced with an approval is not one', async () => {
      const replaced = pullRequest({
        reviewDecision: 'APPROVED',
        reviews: [review('CHANGES_REQUESTED', 5), review('APPROVED', 12)],
      })

      expect(report(await watch(sandbox, replaced)).event).toBe('approved')
    })

    test('a dismissed request is not one', async () => {
      const dismissed = pullRequest({ reviews: [review('DISMISSED', 5)] })

      expect(await atOnce(sandbox, dismissed)).toBe('timeout')
    })

    test("the owner's unsubmitted review is not one, and has no time to count", async () => {
      const pending = pullRequest({ reviews: [review('PENDING', null)] })

      const result = report(await watch(sandbox, pending, '--timeout', '0'))
      expect(result.event).toBe('timeout')
      expect(result.comments_through).toBeNull()
    })

    test('a request from someone who may not write to the repository is a comment', async () => {
      const stranger = pullRequest({
        reviews: [review('CHANGES_REQUESTED', 5, 'passer-by')],
        opinionated: [],
      })

      expect(report(await watch(sandbox, stranger)).event).toBe('commented')
    })
  })

  describe('comments', () => {
    test("the owner's review that only comments is `commented`", async () => {
      const commented = pullRequest({ reviews: [review('COMMENTED', 5)] })

      const result = report(await watch(sandbox, commented))
      expect(result.event).toBe('commented')
      expect(result.comments).toEqual([{ author: OWNER_LOGIN, is_bot: false, at: at(5) }])
    })

    test("a reviewer's review that only comments is `commented`", async () => {
      const commented = pullRequest({ reviews: [review('COMMENTED', 5, 'colleague')] })

      const result = report(await watch(sandbox, commented))
      expect(result.event).toBe('commented')
      expect(result.comments).toEqual([{ author: 'colleague', is_bot: false, at: at(5) }])
      expect(result.comments_through).toBe(at(5))
    })

    test('a conversation comment from someone else is `commented`', async () => {
      const commented = pullRequest({ comments: [comment(6, 'colleague')] })

      const result = report(await watch(sandbox, commented))
      expect(result.event).toBe('commented')
      expect(result.comments).toEqual([{ author: 'colleague', is_bot: false, at: at(6) }])
    })

    test('every comment since the last answer is listed, oldest first', async () => {
      const several = pullRequest({
        reviews: [review('COMMENTED', 3, 'colleague'), review('COMMENTED', 8, 'colleague')],
        comments: [comment(4), comment(6, 'other')],
      })

      const result = report(await watch(sandbox, several))
      expect(result.comments).toEqual([
        { author: 'other', is_bot: false, at: at(6) },
        { author: 'colleague', is_bot: false, at: at(8) },
      ])
      expect(result.comments_through).toBe(at(8))
    })

    test("a review bot's comment says it comes from a bot", async () => {
      const result = report(
        await watch(sandbox, pullRequest({ reviews: [botReview('COMMENTED', 5)] })),
      )

      expect(result.event).toBe('commented')
      expect(result.comments).toEqual([{ author: REVIEW_BOT_LOGIN, is_bot: true, at: at(5) }])
    })

    test("the author's own comments are not `commented`", async () => {
      const own = pullRequest({
        reviews: [review('COMMENTED', 5, BOT_LOGIN)],
        comments: [comment(6)],
      })

      expect(await atOnce(sandbox, own)).toBe('timeout')
    })

    test("the author's later comment answers the ones before it", async () => {
      const answered = pullRequest({
        reviews: [review('COMMENTED', 5, 'colleague')],
        comments: [comment(7)],
      })

      expect(await atOnce(sandbox, answered)).toBe('timeout')
    })

    test("a reviewer's later approval answers their own comments, not anyone else's", async () => {
      const answered = pullRequest({
        ...approvedState,
        reviews: [review('COMMENTED', 4), review('APPROVED', 9)],
        comments: [comment(6, OWNER_LOGIN)],
      })
      const other = pullRequest({
        ...approvedState,
        reviews: [review('APPROVED', 9)],
        comments: [comment(6, 'colleague')],
      })

      expect(report(await watch(sandbox, answered)).event).toBe('approved')
      expect(report(await watch(sandbox, other)).event).toBe('commented')
    })

    test('--after keeps quiet about comments up to that time', async () => {
      const seen = pullRequest({ comments: [comment(5, 'colleague')] })
      const newer = pullRequest({ comments: [comment(5, 'colleague'), comment(6, 'colleague')] })

      expect(await atOnce(sandbox, seen, '--after', at(5))).toBe('timeout')
      const result = report(await watch(sandbox, newer, '--after', at(5)))
      expect(result.comments).toEqual([{ author: 'colleague', is_bot: false, at: at(6) }])
    })

    test('an approval is not a comment', async () => {
      expect(report(await watch(sandbox, pullRequest(approvedState))).event).toBe('approved')
    })

    test('an approval with line comments is a comment', async () => {
      const approved = pullRequest({
        reviewDecision: 'APPROVED',
        reviews: [{ ...review('APPROVED', 5, 'colleague'), comments: { totalCount: 2 } }],
      })

      const result = report(await watch(sandbox, approved))
      expect(result.event).toBe('commented')
      expect(result.comments).toEqual([{ author: 'colleague', is_bot: false, at: at(5) }])
    })

    test('after it is answered, the same approval is approved', async () => {
      const approved = pullRequest({
        reviewDecision: 'APPROVED',
        reviews: [{ ...review('APPROVED', 5, 'colleague'), comments: { totalCount: 2 } }],
      })

      const result = report(await watch(sandbox, approved, '--after', at(5)))
      expect(result.event).toBe('approved')
    })

    test('an approval with a body and no line comments is not a comment', async () => {
      const approved = pullRequest({
        reviewDecision: 'APPROVED',
        reviews: [{ ...review('APPROVED', 5, 'colleague'), comments: { totalCount: 0 } }],
      })

      expect(report(await watch(sandbox, approved)).event).toBe('approved')
    })

    test('a later approval answers an approval that had line comments', async () => {
      const approved = pullRequest({
        reviewDecision: 'APPROVED',
        reviews: [
          { ...review('APPROVED', 5, 'colleague'), comments: { totalCount: 2 } },
          review('APPROVED', 8, 'colleague'),
        ],
      })

      expect(report(await watch(sandbox, approved)).event).toBe('approved')
    })

    test('an unsubmitted or dismissed review is not a comment', async () => {
      const quiet = pullRequest({
        reviews: [review('PENDING', null, 'colleague'), review('DISMISSED', 5, 'colleague')],
      })

      expect(await atOnce(sandbox, quiet)).toBe('timeout')
    })

    test('comments_through says how far the comments go, also once they are answered', async () => {
      const answered = pullRequest({
        reviews: [review('APPROVED', 4)],
        comments: [comment(6, 'colleague'), comment(7)],
      })

      const result = report(await watch(sandbox, answered, '--timeout', '0'))
      expect(result.event).toBe('timeout')
      expect(result.comments).toEqual([])
      expect(result.comments_through).toBe(at(6))
    })

    test('a comment from an account that no longer exists is still a comment', async () => {
      const ghost = pullRequest({
        reviews: [{ state: 'COMMENTED', submittedAt: at(5), author: null }],
        comments: [{ createdAt: at(6), author: null }],
      })

      const result = report(await watch(sandbox, ghost))
      expect(result.event).toBe('commented')
      expect(result.comments).toEqual([
        { author: '', is_bot: false, at: at(5) },
        { author: '', is_bot: false, at: at(6) },
      ])
    })

    test("a comment from a quiet login doesn't end the watch", async () => {
      const commented = pullRequest({ comments: [botComment(5, 'vercel')] })

      expect(await atOnce(sandbox, commented, '--quiet-login', 'vercel')).toBe('timeout')
      expect(await atOnce(sandbox, commented)).toBe('commented')
    })

    test('a quiet login is compared without case and without [bot]', async () => {
      const commented = pullRequest({ comments: [botComment(5, 'vercel')] })

      expect(await atOnce(sandbox, commented, '--quiet-login', 'Vercel[bot]')).toBe('timeout')
    })

    test("a quiet login's review still ends the watch", async () => {
      const reviewed = pullRequest({ reviews: [review('COMMENTED', 5, 'vercel')] })

      const result = report(await watch(sandbox, reviewed, '--quiet-login', 'vercel'))
      expect(result.event).toBe('commented')
      expect(result.comments?.[0]).toMatchObject({ author: 'vercel', at: at(5) })
      expect(result.comments?.[0]).not.toHaveProperty('quiet')
    })

    test('another comment ends the watch, and the quiet one is listed with its mark', async () => {
      const commented = pullRequest({
        comments: [botComment(5, 'vercel'), comment(6, 'colleague')],
      })

      const result = report(await watch(sandbox, commented, '--quiet-login', 'vercel[bot]'))
      expect(result.event).toBe('commented')
      expect(result.comments?.map((one) => one.author)).toEqual(['vercel', 'colleague'])
      expect(result.comments?.[0]).toMatchObject({ is_bot: true, at: at(5), quiet: true })
      expect(result.comments?.[1]).toMatchObject({ is_bot: false, at: at(6) })
      expect(result.comments?.[1]).not.toHaveProperty('quiet')
    })

    test('a person can be quiet too', async () => {
      const commented = pullRequest({ comments: [comment(5, OWNER_LOGIN)] })

      expect(await atOnce(sandbox, commented, '--quiet-login', OWNER_LOGIN)).toBe('timeout')
    })

    test('comments_through moves past a quiet comment', async () => {
      const commented = pullRequest({ comments: [botComment(5, 'vercel')] })

      const result = report(
        await watch(sandbox, commented, '--timeout', '0', '--quiet-login', 'vercel'),
      )
      expect(result.event).toBe('timeout')
      expect(result.comments_through).toBe(at(5))
    })

    test('a `behind` report lists a new comment too', async () => {
      const behind = pullRequest({
        mergeStateStatus: 'BEHIND',
        comments: [comment(6, OWNER_LOGIN)],
      })

      const result = report(await watchWith(sandbox, behind, comparison(2)))
      expect(result.event).toBe('behind')
      expect(result.comments).toEqual([{ author: OWNER_LOGIN, is_bot: false, at: at(6) }])
      expect(result.comments_through).toBe(at(6))
    })

    test('a `checks-failed` report lists a new comment too', async () => {
      const failing = pullRequest({
        comments: [comment(6, 'colleague')],
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      const result = report(await watch(sandbox, failing))
      expect(result.event).toBe('checks-failed')
      expect(result.comments).toEqual([{ author: 'colleague', is_bot: false, at: at(6) }])
    })

    test('a `conflict` report lists a new comment too', async () => {
      const conflicted = pullRequest({
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        comments: [comment(6, 'colleague')],
      })

      const result = report(await watch(sandbox, conflicted))
      expect(result.event).toBe('conflict')
      expect(result.comments).toEqual([{ author: 'colleague', is_bot: false, at: at(6) }])
    })

    test('a report with nothing new has an empty list, never null', async () => {
      const merged = report(await watch(sandbox, pullRequest({ state: 'MERGED' })))
      const closed = report(await watch(sandbox, pullRequest({ state: 'CLOSED' })))
      const timeout = report(await watch(sandbox, pullRequest(), '--timeout', '0'))
      const waiting = report(await watch(sandbox, pullRequest(), '--once'))

      expect(merged.event).toBe('merged')
      expect(merged.comments).toEqual([])
      expect(closed.event).toBe('closed')
      expect(closed.comments).toEqual([])
      expect(timeout.event).toBe('timeout')
      expect(timeout.comments).toEqual([])
      expect(waiting.event).toBe('waiting')
      expect(waiting.comments).toEqual([])
    })

    test("--ignore commented keeps a comment from ending the watch, and it's still listed", async () => {
      const commented = pullRequest({ comments: [comment(6, 'colleague')] })

      const result = report(
        await watch(sandbox, commented, '--timeout', '0', '--ignore', 'commented'),
      )
      expect(result.event).toBe('timeout')
      expect(result.comments).toEqual([{ author: 'colleague', is_bot: false, at: at(6) }])
    })
  })

  describe('conflicts and a branch that is behind', () => {
    test('a conflict with the base is `conflict`', async () => {
      const conflicted = pullRequest({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })

      expect(report(await watch(sandbox, conflicted)).event).toBe('conflict')
    })

    test('a branch the rules want up to date is `behind`', async () => {
      expect(report(await watch(sandbox, pullRequest({ mergeStateStatus: 'BEHIND' }))).event).toBe(
        'behind',
      )
    })

    describe('when GitHub says the branch is behind', () => {
      const behind = (overrides = {}) => pullRequest({ mergeStateStatus: 'BEHIND', ...overrides })
      const compared = (sandbox: Sandbox) =>
        githubRequests(sandbox).filter((one) => one.path.includes('/compare/'))

      test('and the head lacks commits of its base, it is `behind`', async () => {
        const result = report(await watchWith(sandbox, behind(), comparison(3)))

        expect(result.event).toBe('behind')
        expect(result.behind_by).toBe(3)
        expect(result.merge_state).toBe('BEHIND')
      })

      test('and the head lacks nothing, it is not `behind`', async () => {
        const result = report(await watchWith(sandbox, behind(), comparison(0), '--timeout', '0'))

        expect(result.event).toBe('timeout')
        expect(result.behind_by).toBe(0)
        expect(result.merge_state).toBe('BEHIND')
      })

      test('and the head lacks nothing, the watch goes on past it', async () => {
        const merged = pullRequest({ state: 'MERGED' })

        const result = report(await watchWith(sandbox, looks(behind(), merged), comparison(0)))

        expect(result.event).toBe('merged')
        expect(compared(sandbox)).toHaveLength(1)
        expect(githubRequests(sandbox)).toHaveLength(3)
      })

      test('and the comparison can not be read, it is `behind` with no count', async () => {
        const result = report(await watchWith(sandbox, behind(), comparison({ status: 500 })))

        expect(result.event).toBe('behind')
        expect(result.behind_by).toBeNull()
      })

      test('and the comparison has no number in it, it is `behind` with no count', async () => {
        const result = report(await watchWith(sandbox, behind(), comparison({ body: {} })))

        expect(result.event).toBe('behind')
        expect(result.behind_by).toBeNull()
      })

      test('and the head lacks nothing, a failed check is `checks-failed`', async () => {
        const failing = behind({ checks: [check('Checks', 'FAILURE', true)], rollup: 'FAILURE' })

        const result = report(await watchWith(sandbox, failing, comparison(0)))
        expect(result.event).toBe('checks-failed')
        expect(result.behind_by).toBe(0)
      })

      test('and the head lacks nothing, a new comment is `commented`', async () => {
        const commented = behind({ comments: [comment(6, 'colleague')] })

        const result = report(await watchWith(sandbox, commented, comparison(0)))
        expect(result.event).toBe('commented')
        expect(result.behind_by).toBe(0)
      })

      test('and the head lacks nothing, an approval is `approved`', async () => {
        const result = report(await watchWith(sandbox, behind(approvedState), comparison(0)))

        expect(result.event).toBe('approved')
        expect(result.behind_by).toBe(0)
      })

      test('a pull request GitHub does not call behind is never compared', async () => {
        const result = report(await watchWith(sandbox, pullRequest(), comparison(2), '--once'))

        expect(result.behind_by).toBeNull()
        expect(compared(sandbox)).toEqual([])
        expect(githubRequests(sandbox)).toHaveLength(1)
      })

      test('a pull request that is not open is never compared', async () => {
        const merged = behind({ state: 'MERGED' })

        const result = report(await watchWith(sandbox, merged, comparison(2)))
        expect(result.event).toBe('merged')
        expect(result.behind_by).toBeNull()
        expect(compared(sandbox)).toEqual([])
      })

      test('--ignore behind compares nothing', async () => {
        const result = report(
          await watchWith(sandbox, behind(), comparison(2), '--timeout', '0', '--ignore', 'behind'),
        )

        expect(result.event).toBe('timeout')
        expect(result.behind_by).toBeNull()
        expect(compared(sandbox)).toEqual([])
      })

      test('a base GitHub can not name is `behind`, and nothing is compared', async () => {
        const result = report(await watchWith(sandbox, behind({ baseOid: null }), comparison(0)))

        expect(result.event).toBe('behind')
        expect(result.behind_by).toBeNull()
        expect(compared(sandbox)).toEqual([])
      })

      test('compares the head with the base once per look', async () => {
        await watchWith(sandbox, behind(), comparison(2))

        const requests = compared(sandbox)
        expect(requests).toHaveLength(1)
        expect(requests[0]?.method).toBe('GET')
        expect(requests[0]?.asUser).toBe(true)
      })
    })

    describe('when agent-pr.syncBehind says when to sync', () => {
      const behind = (overrides = {}) => pullRequest({ mergeStateStatus: 'BEHIND', ...overrides })
      const compared = (sandbox: Sandbox) =>
        githubRequests(sandbox).filter((one) => one.path.includes('/compare/'))
      const syncBehind = (value: string) => git('config', '--global', 'agent-pr.syncBehind', value)

      test('never leaves `behind` out, and compares nothing', async () => {
        await syncBehind('never')

        const result = report(await watchWith(sandbox, behind(), comparison(2), '--timeout', '0'))

        expect(result.event).toBe('timeout')
        expect(result.merge_state).toBe('BEHIND')
        expect(result.behind_by).toBeNull()
        expect(compared(sandbox)).toEqual([])
      })

      test('never still reports what comes after `behind`', async () => {
        await syncBehind('never')
        const commented = behind({ comments: [comment(6, 'colleague')] })

        const result = report(await watchWith(sandbox, commented, comparison(2)))
        expect(result.event).toBe('commented')
        expect(compared(sandbox)).toEqual([])
      })

      test('approved with nobody approved waits, and says how far behind the head is', async () => {
        await syncBehind('approved')

        const result = report(await watchWith(sandbox, behind(), comparison(2), '--timeout', '0'))

        expect(result.event).toBe('timeout')
        expect(result.behind_by).toBe(2)
        expect(compared(sandbox)).toHaveLength(1)
      })

      test('approved with nobody approved goes on to the later events', async () => {
        await syncBehind('approved')
        const failing = behind({ checks: [check('Checks', 'FAILURE', true)], rollup: 'FAILURE' })

        const result = report(await watchWith(sandbox, failing, comparison(2)))
        expect(result.event).toBe('checks-failed')
        expect(result.behind_by).toBe(2)
      })

      test("approved with GitHub's decision `APPROVED` is `behind`", async () => {
        await syncBehind('approved')

        const result = report(
          await watchWith(sandbox, behind({ reviewDecision: 'APPROVED' }), comparison(2)),
        )

        expect(result.event).toBe('behind')
        expect(result.behind_by).toBe(2)
      })

      test('approved with no decision and a latest review that approves is `behind`', async () => {
        await syncBehind('approved')
        const approved = behind({ reviewDecision: null, reviews: [review('APPROVED', 5)] })

        expect(report(await watchWith(sandbox, approved, comparison(2))).event).toBe('behind')
      })

      test('approved, a later comment does not undo an approval', async () => {
        await syncBehind('approved')
        const approved = behind({
          reviewDecision: null,
          reviews: [review('APPROVED', 5), review('COMMENTED', 6)],
        })

        expect(report(await watchWith(sandbox, approved, comparison(2))).event).toBe('behind')
      })

      test('approved, one approval is enough while another reviewer has not approved', async () => {
        await syncBehind('approved')
        const approved = behind({
          reviewDecision: null,
          reviews: [review('APPROVED', 5, 'alice'), review('CHANGES_REQUESTED', 6, 'bob')],
        })

        expect(report(await watchWith(sandbox, approved, comparison(2))).event).toBe('behind')
      })

      test('approved, an approval followed by a request for changes does not count', async () => {
        await syncBehind('approved')
        const withdrawn = behind({
          reviewDecision: null,
          reviews: [review('APPROVED', 5), review('CHANGES_REQUESTED', 6)],
        })

        const result = report(await watchWith(sandbox, withdrawn, comparison(2)))
        expect(result.event).not.toBe('behind')
        expect(result.behind_by).toBe(2)
      })

      test('approved, an approval that was dismissed does not count', async () => {
        await syncBehind('approved')
        const dismissed = behind({
          reviewDecision: null,
          reviews: [review('APPROVED', 5), review('DISMISSED', 6)],
        })

        const result = report(await watchWith(sandbox, dismissed, comparison(2), '--timeout', '0'))
        expect(result.event).toBe('timeout')
        expect(result.behind_by).toBe(2)
      })

      test("approved, a review bot's approval does not count", async () => {
        await syncBehind('approved')
        const botApproved = behind({ reviewDecision: null, reviews: [botReview('APPROVED', 5)] })

        const result = report(
          await watchWith(sandbox, botApproved, comparison(2), '--timeout', '0'),
        )
        expect(result.event).toBe('timeout')
        expect(result.behind_by).toBe(2)
      })

      test("approved, the pull request's author approving does not count", async () => {
        await syncBehind('approved')
        const own = behind({
          reviewDecision: null,
          reviews: [review('APPROVED', 5, BOT_LOGIN)],
        })

        const result = report(await watchWith(sandbox, own, comparison(2), '--timeout', '0'))
        expect(result.event).toBe('timeout')
      })

      test('approved, with a person approving and the head lacking nothing, is not `behind`', async () => {
        await syncBehind('approved')
        const approved = behind({ reviewDecision: null, reviews: [review('APPROVED', 5)] })

        const result = report(await watchWith(sandbox, approved, comparison(0), '--timeout', '0'))
        expect(result.event).toBe('timeout')
        expect(result.behind_by).toBe(0)
      })

      test('--ignore behind leaves it out under approved too, and compares nothing', async () => {
        await syncBehind('approved')

        const result = report(
          await watchWith(
            sandbox,
            behind({ reviewDecision: 'APPROVED' }),
            comparison(2),
            '--timeout',
            '0',
            '--ignore',
            'behind',
          ),
        )

        expect(result.event).toBe('approved')
        expect(result.behind_by).toBeNull()
        expect(compared(sandbox)).toEqual([])
      })

      test('always is what it is without the setting, and is read without regard to case', async () => {
        await syncBehind('Always')

        const result = report(await watchWith(sandbox, behind(), comparison(2)))

        expect(result.event).toBe('behind')
        expect(result.behind_by).toBe(2)
      })

      test('a value that is none of the three is left out, says so, and always stands', async () => {
        await syncBehind('sometimes')

        const result = await watchWith(sandbox, behind(), comparison(2))

        expect(result.code).toBe(0)
        expect(result.stderr).toBe(
          'pr-watch: agent-pr.syncBehind is "sometimes", which is none of always, approved and never. It stays always.\n',
        )
        const printed = JSON.parse(result.stdout)
        expect(printed.event).toBe('behind')
        expect(printed.behind_by).toBe(2)
      })
    })

    test("a state GitHub hasn't worked out yet is looked at again", async () => {
      const unknown = pullRequest({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })
      const conflicted = pullRequest({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })

      expect(report(await watch(sandbox, looks(unknown, conflicted))).event).toBe('conflict')
      expect(githubRequests(sandbox)).toHaveLength(2)
    })
  })

  describe('checks', () => {
    test.each(['SUCCESS', 'NEUTRAL', 'SKIPPED'])(
      'a check that ended %s passes',
      async (conclusion) => {
        const passing = pullRequest({ checks: [check('Checks', conclusion, true)] })

        const result = report(await watch(sandbox, passing, '--timeout', '0'))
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

        const result = report(await watch(sandbox, failing))
        expect(result.event).toBe('checks-failed')
        expect(result.checks.failed).toEqual([{ name: 'Checks', conclusion, required: true }])
      },
    )

    test.each(['FAILURE', 'ERROR'])('a commit status of %s failed', async (state) => {
      const failing = pullRequest({ checks: [status('deploy', state)], rollup: 'FAILURE' })

      const result = report(await watch(sandbox, failing))
      expect(result.event).toBe('checks-failed')
      expect(result.checks.failed).toEqual([{ name: 'deploy', conclusion: state, required: false }])
    })

    test.each(['PENDING', 'EXPECTED'])('a commit status of %s is still running', async (state) => {
      const running = pullRequest({ checks: [status('deploy', state)], rollup: 'PENDING' })

      const result = report(await watch(sandbox, running, '--timeout', '0'))
      expect(result.event).toBe('timeout')
      expect(result.checks.pending).toEqual(['deploy'])
    })

    test('a failed required check ends the watch while others run', async () => {
      const failing = pullRequest({
        checks: [check('Checks', 'FAILURE', true), check('Lint', null)],
        rollup: 'FAILURE',
      })

      expect(report(await watch(sandbox, failing)).event).toBe('checks-failed')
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

      const result = report(await watch(sandbox, looks(running, finished)))
      expect(result.event).toBe('checks-failed')
      expect(result.checks.failed.map((one) => one.name)).toEqual(['Lint'])
      expect(githubRequests(sandbox)).toHaveLength(2)
    })

    test("a run that a later run of the same check replaced doesn't count", async () => {
      const replaced = pullRequest({
        ...approvedState,
        checks: [
          run('Checks', 'FAILURE', true, { id: 1 }),
          run('Checks', 'SUCCESS', true, { id: 2 }),
        ],
        rollup: 'SUCCESS',
      })

      const result = report(await watch(sandbox, replaced))
      expect(result.event).toBe('approved')
      expect(result.checks.failed).toEqual([])
    })

    test('the run with the highest id is the latest, wherever GitHub lists it', async () => {
      const replaced = pullRequest({
        ...approvedState,
        checks: [
          run('Checks', 'SUCCESS', true, { id: 2 }),
          run('Checks', 'FAILURE', true, { id: 1 }),
        ],
        rollup: 'SUCCESS',
      })

      const result = report(await watch(sandbox, replaced))
      expect(result.event).toBe('approved')
      expect(result.checks.failed).toEqual([])
    })

    test('a later failing run replaces an earlier passing one', async () => {
      const failing = pullRequest({
        checks: [
          run('Checks', 'SUCCESS', true, { id: 1 }),
          run('Checks', 'FAILURE', true, { id: 2 }),
        ],
        rollup: 'FAILURE',
      })

      const result = report(await watch(sandbox, failing))
      expect(result.event).toBe('checks-failed')
      expect(result.checks.failed).toEqual([
        { name: 'Checks', conclusion: 'FAILURE', required: true },
      ])
    })

    test('a later run that is still going replaces a finished one', async () => {
      const rerunning = pullRequest({
        checks: [run('Checks', 'FAILURE', false, { id: 1 }), run('Checks', null, false, { id: 2 })],
        rollup: 'PENDING',
      })

      const result = report(await watch(sandbox, rerunning, '--timeout', '0'))
      expect(result.checks.pending).toEqual(['Checks'])
      expect(result.checks.failed).toEqual([])
    })

    test('the same name in two workflows is two checks', async () => {
      const failing = pullRequest({
        checks: [
          run('Checks', 'SUCCESS', true, { id: 2, workflow: 'CI' }),
          run('Checks', 'FAILURE', true, { id: 1, workflow: 'Nightly' }),
        ],
        rollup: 'FAILURE',
      })

      const result = report(await watch(sandbox, failing))
      expect(result.event).toBe('checks-failed')
      expect(result.checks.failed).toEqual([
        { name: 'Checks', conclusion: 'FAILURE', required: true },
      ])
    })

    test('the same check from two events is two checks', async () => {
      const failing = pullRequest({
        checks: [
          run('Checks', 'FAILURE', true, { id: 1, event: 'push' }),
          run('Checks', 'SUCCESS', true, { id: 2, event: 'pull_request' }),
        ],
        rollup: 'FAILURE',
      })

      const result = report(await watch(sandbox, failing))
      expect(result.event).toBe('checks-failed')
      expect(result.checks.failed).toEqual([
        { name: 'Checks', conclusion: 'FAILURE', required: true },
      ])
    })

    test('the order GitHub gave is kept', async () => {
      const failing = pullRequest({
        checks: [
          run('Zeta', 'FAILURE', true, { id: 30 }),
          run('Alpha', 'FAILURE', true, { id: 10 }),
          run('Mid', 'FAILURE', true, { id: 20 }),
        ],
        rollup: 'FAILURE',
      })

      const result = report(await watch(sandbox, failing))
      expect(result.checks.failed.map((one) => one.name)).toEqual(['Zeta', 'Alpha', 'Mid'])
    })

    test('check runs without ids fall back to when they started', async () => {
      const replaced = pullRequest({
        ...approvedState,
        checks: [
          { ...check('Checks', 'FAILURE', true), startedAt: at(1) },
          { ...check('Checks', 'SUCCESS', true), startedAt: at(2) },
        ],
        rollup: 'SUCCESS',
      })

      const result = report(await watch(sandbox, replaced))
      expect(result.event).toBe('approved')
      expect(result.checks.failed).toEqual([])
    })

    test('a commit with no checks at all has nothing failed and nothing running', async () => {
      const result = report(await watch(sandbox, pullRequest({ checks: null }), '--timeout', '0'))

      expect(result.event).toBe('timeout')
      expect(result.checks).toEqual({ failed: [], pending: [] })
    })

    test("a failed check that is quiet doesn't end the watch", async () => {
      const failing = pullRequest({ checks: [check('e2e', 'FAILURE')], rollup: 'FAILURE' })

      expect(await atOnce(sandbox, failing, '--quiet-check', 'e2e')).toBe('timeout')
      expect(await atOnce(sandbox, failing)).toBe('checks-failed')
    })

    test('a quiet check is matched by its whole name', async () => {
      const failing = pullRequest({
        checks: [check('e2e tests (chrome)', 'FAILURE')],
        rollup: 'FAILURE',
      })

      expect(await atOnce(sandbox, failing, '--quiet-check', 'e2e')).toBe('checks-failed')
      expect(await atOnce(sandbox, failing, '--quiet-check', 'e2e tests (chrome)')).toBe('timeout')
    })

    test('a required check is never quiet', async () => {
      const failing = pullRequest({ checks: [check('e2e', 'FAILURE', true)], rollup: 'FAILURE' })

      expect(await atOnce(sandbox, failing, '--quiet-check', 'e2e')).toBe('checks-failed')
    })

    test('another failure still ends the watch, and the quiet one is marked', async () => {
      const failing = pullRequest({
        checks: [check('e2e', 'FAILURE'), check('lint', 'FAILURE')],
        rollup: 'FAILURE',
      })

      const result = report(await watch(sandbox, failing, '--quiet-check', 'e2e'))
      expect(result.event).toBe('checks-failed')
      const e2e = result.checks.failed.find((one) => one.name === 'e2e')
      const lint = result.checks.failed.find((one) => one.name === 'lint')
      expect(e2e).toMatchObject({ conclusion: 'FAILURE', required: false, quiet: true })
      expect(lint).toMatchObject({ conclusion: 'FAILURE', required: false })
      expect(lint).not.toHaveProperty('quiet')
    })

    test("a quiet check that is still running doesn't hold back approved", async () => {
      const running = pullRequest({
        ...approvedState,
        checks: [check('Checks', 'SUCCESS', true), check('e2e', null)],
        rollup: 'PENDING',
      })

      const result = report(await watch(sandbox, running, '--quiet-check', 'e2e'))
      expect(result.event).toBe('approved')
      expect(result.checks.pending).toContain('e2e')
      expect(await atOnce(sandbox, running)).toBe('timeout')
    })

    test("a quiet check that is still running doesn't hold back another failure", async () => {
      const failing = pullRequest({
        checks: [check('e2e', null), check('lint', 'FAILURE')],
        rollup: 'FAILURE',
      })

      expect(await atOnce(sandbox, failing, '--quiet-check', 'e2e')).toBe('checks-failed')
      expect(await atOnce(sandbox, failing)).toBe('timeout')
    })

    test('a quiet commit status counts by its context', async () => {
      const failing = pullRequest({
        checks: [status('deploy/preview', 'FAILURE')],
        rollup: 'FAILURE',
      })

      expect(await atOnce(sandbox, failing, '--quiet-check', 'deploy/preview')).toBe('timeout')
    })

    test('--quiet-check can be given more than once', async () => {
      const failing = pullRequest({
        checks: [check('e2e', 'FAILURE'), check('lint', 'FAILURE')],
        rollup: 'FAILURE',
      })

      expect(await atOnce(sandbox, failing, '--quiet-check', 'e2e')).toBe('checks-failed')
      expect(await atOnce(sandbox, failing, '--quiet-check', 'e2e', '--quiet-check', 'lint')).toBe(
        'timeout',
      )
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

      expect(await atOnce(sandbox, failing)).toBe('checks-failed')
      expect(await atOnce(sandbox, running)).toBe('timeout')
    })
  })

  describe('a base branch whose own checks failed', () => {
    test('a failed check on a base whose own check failed after a push is `base-failed`', async () => {
      const result = report(await watch(sandbox, pullRequest({ ...failingChecks, ...redBase })))

      expect(result.event).toBe('base-failed')
      expect(result.checks.failed).toEqual([
        { name: 'Checks', conclusion: 'FAILURE', required: true },
      ])
      expect(result.base).toEqual({
        oid: BASE,
        failed: [{ name: 'Checks', run_id: 700 }],
        pending: [],
      })
    })

    test('--ignore base-failed waits while the base is red, then is `checks-failed` once it is green', async () => {
      const waiting = pullRequest({ ...failingChecks, ...redBase })
      const fixed = pullRequest({ ...failingChecks, ...greenBase })

      const result = report(
        await watch(sandbox, repeated(waiting, 2, fixed), '--ignore', 'base-failed'),
      )
      expect(result.event).toBe('checks-failed')
      expect(result.base).toEqual({ oid: FIXED_BASE, failed: [], pending: [] })
      expect(githubRequests(sandbox)).toHaveLength(3)
    })

    test('--ignore base-failed goes on to the later events while the base is red', async () => {
      const commented = pullRequest({
        ...failingChecks,
        ...redBase,
        comments: [comment(6, 'colleague')],
      })

      expect(await atOnce(sandbox, commented, '--ignore', 'base-failed')).toBe('commented')
    })

    test('--ignore checks-failed leaves out `base-failed` too', async () => {
      const failing = pullRequest({ ...failingChecks, ...redBase })

      expect(await atOnce(sandbox, failing, '--ignore', 'checks-failed')).toBe('timeout')
    })

    test.each(['schedule', 'workflow_dispatch', 'pull_request'])(
      'a check that failed on the base in a run that %s started is left out',
      async (event) => {
        const failing = pullRequest({
          ...failingChecks,
          baseChecks: [baseRun('Checks', 'FAILURE', { event }), {}],
        })

        const result = report(await watch(sandbox, failing))
        expect(result.event).toBe('checks-failed')
        expect(result.base).toEqual({ oid: BASE, failed: [], pending: [] })
      },
    )

    test("a red base doesn't end the watch while the pull request's own checks pass", async () => {
      const result = report(await watch(sandbox, pullRequest(redBase), '--timeout', '0'))

      expect(result.event).toBe('timeout')
      expect(result.base.failed).toEqual([{ name: 'Checks', run_id: 700 }])
    })

    test('lists the push checks on the base that failed or are still running', async () => {
      const running = pullRequest({
        baseChecks: [
          baseRun('Checks', 'SUCCESS'),
          baseRun('Recheck pull requests', null, { runId: 702 }),
          baseRun('Lint', 'CANCELLED', { runId: 703 }),
        ],
      })

      const result = report(await watch(sandbox, running, '--timeout', '0'))
      expect(result.base).toEqual({
        oid: BASE,
        failed: [{ name: 'Lint', run_id: 703 }],
        pending: [{ name: 'Recheck pull requests', run_id: 702 }],
      })
    })

    test('a base GitHub can not name has no checks', async () => {
      const result = report(await watch(sandbox, pullRequest({ ...failingChecks, baseOid: null })))

      expect(result.event).toBe('checks-failed')
      expect(result.base).toEqual({ oid: null, failed: [], pending: [] })
    })
  })

  describe('approved', () => {
    test('an approval is `approved` once two looks in a row have seen it', async () => {
      const result = report(await watch(sandbox, pullRequest(approvedState)))

      expect(result.event).toBe('approved')
      expect(result.review_decision).toBe('APPROVED')
      expect(githubRequests(sandbox)).toHaveLength(2)
    })

    test('a pull request that merges right after its approval is `merged`', async () => {
      const merged = pullRequest({ ...approvedState, state: 'MERGED' })

      expect(report(await watch(sandbox, looks(pullRequest(approvedState), merged))).event).toBe(
        'merged',
      )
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

      const result = report(await watch(sandbox, repeated(running, 3, failed)))
      expect(result.event).toBe('checks-failed')
      expect(result.review_decision).toBe('APPROVED')
      expect(githubRequests(sandbox)).toHaveLength(4)
    })

    test('an approval seen once counts when the time is up', async () => {
      expect(await atOnce(sandbox, pullRequest(approvedState))).toBe('approved')
    })
  })

  describe('--on checks-passed', () => {
    const passing = pullRequest({
      checks: [check('Checks', 'SUCCESS', true), status('deploy', 'SUCCESS')],
    })

    test('a pull request whose checks all passed is `checks-passed`', async () => {
      const result = report(await watch(sandbox, passing, '--on', 'checks-passed'))

      expect(result.event).toBe('checks-passed')
      expect(result.checks).toEqual({ failed: [], pending: [] })
      expect(githubRequests(sandbox)).toHaveLength(1)
    })

    test('without the option, the same pull request is `timeout`, and `waiting` once', async () => {
      expect(await atOnce(sandbox, passing)).toBe('timeout')
      expect(report(await watch(sandbox, passing, '--once')).event).toBe('waiting')
    })

    test('--once prints `checks-passed` when it holds', async () => {
      const result = report(await watch(sandbox, passing, '--once', '--on', 'checks-passed'))

      expect(result.event).toBe('checks-passed')
      expect(githubRequests(sandbox)).toHaveLength(1)
    })

    test('a check that is still running holds it back', async () => {
      const running = pullRequest({
        checks: [check('Checks', 'SUCCESS', true), check('Lint', null)],
        rollup: 'PENDING',
      })

      expect(await atOnce(sandbox, running, '--on', 'checks-passed')).toBe('timeout')
    })

    test('a failed check is `checks-failed`, not `checks-passed`', async () => {
      const failing = pullRequest({
        checks: [check('Checks', 'SUCCESS', true), check('Lint', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      expect(report(await watch(sandbox, failing, '--on', 'checks-passed')).event).toBe(
        'checks-failed',
      )
    })

    test('a failed check nothing requires also keeps it from `checks-passed`', async () => {
      const failing = pullRequest({
        checks: [check('Checks', 'SUCCESS', true), check('Lint', 'FAILURE')],
        rollup: 'FAILURE',
      })

      expect(report(await watch(sandbox, failing, '--on', 'checks-passed')).event).toBe(
        'checks-failed',
      )
    })

    test.each([
      ['null', null],
      ['an empty list', []],
    ])('a commit whose checks are %s has none that passed', async (_name, checks) => {
      const none = pullRequest({ checks, rollup: 'SUCCESS' })

      expect(await atOnce(sandbox, none, '--on', 'checks-passed')).toBe('timeout')
    })

    test('a check that is only quiet is not one that passed', async () => {
      const quiet = pullRequest({ checks: [check('e2e', 'SUCCESS')] })

      expect(await atOnce(sandbox, quiet, '--on', 'checks-passed', '--quiet-check', 'e2e')).toBe(
        'timeout',
      )
    })

    test("a quiet check that is still running doesn't hold it back", async () => {
      const running = pullRequest({
        checks: [check('Checks', 'SUCCESS', true), check('e2e', null)],
        rollup: 'PENDING',
      })

      const result = report(
        await watch(sandbox, running, '--on', 'checks-passed', '--quiet-check', 'e2e'),
      )
      expect(result.event).toBe('checks-passed')
      expect(result.checks.pending).toEqual(['e2e'])
    })

    test("a quiet check that failed doesn't hold it back, and is listed", async () => {
      const failing = pullRequest({
        checks: [check('Checks', 'SUCCESS', true), check('e2e', 'FAILURE')],
        rollup: 'FAILURE',
      })

      const result = report(
        await watch(sandbox, failing, '--on', 'checks-passed', '--quiet-check', 'e2e'),
      )
      expect(result.event).toBe('checks-passed')
      expect(result.checks.failed).toEqual([
        { name: 'e2e', conclusion: 'FAILURE', required: false, quiet: true },
      ])
    })

    test.each(['NEUTRAL', 'SKIPPED'])('a check that ended %s passed', async (conclusion) => {
      const neutral = pullRequest({ checks: [check('Checks', conclusion, true)] })

      expect(report(await watch(sandbox, neutral, '--on', 'checks-passed')).event).toBe(
        'checks-passed',
      )
    })

    test('an approved pull request whose checks passed is still `approved`', async () => {
      const approved = pullRequest({
        ...approvedState,
        checks: [check('Checks', 'SUCCESS', true), status('deploy', 'SUCCESS')],
      })

      expect(report(await watch(sandbox, approved, '--on', 'checks-passed')).event).toBe('approved')
    })

    test('a comment still comes before it', async () => {
      const commented = pullRequest({ comments: [comment(6, 'colleague')] })

      expect(report(await watch(sandbox, commented, '--on', 'checks-passed')).event).toBe(
        'commented',
      )
    })

    test('with more checks than one page holds, the summary of them decides', async () => {
      const page = [check('Checks', 'SUCCESS', true)]
      const done = pullRequest({ checks: page, rollup: 'SUCCESS', moreChecks: true })
      const running = pullRequest({ checks: page, rollup: 'PENDING', moreChecks: true })

      expect(report(await watch(sandbox, done, '--on', 'checks-passed')).event).toBe(
        'checks-passed',
      )
      expect(await atOnce(sandbox, running, '--on', 'checks-passed')).toBe('timeout')
    })

    test('the watch goes on until the checks have finished', async () => {
      const running = pullRequest({ checks: [check('Checks', null, true)], rollup: 'PENDING' })

      const result = report(await watch(sandbox, looks(running, passing), '--on', 'checks-passed'))
      expect(result.event).toBe('checks-passed')
      expect(githubRequests(sandbox)).toHaveLength(2)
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

      expect(report(await watch(sandbox, everything)).event).toBe('changes-requested')
    })

    test('a conflict comes before a failed check', async () => {
      const both = pullRequest({
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      expect(report(await watch(sandbox, both)).event).toBe('conflict')
    })

    test('a branch that is behind comes before `base-failed`, and `base-failed` before a comment', async () => {
      const behind = pullRequest({ ...failingChecks, ...redBase, mergeStateStatus: 'BEHIND' })
      const commented = pullRequest({
        ...failingChecks,
        ...redBase,
        comments: [comment(6, 'colleague')],
      })

      expect(report(await watch(sandbox, behind)).event).toBe('behind')
      expect(report(await watch(sandbox, commented)).event).toBe('base-failed')
    })

    test('a failed check comes before a comment, and a comment before an approval', async () => {
      const failing = pullRequest({
        comments: [comment(6, 'colleague')],
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })
      const approved = pullRequest({ ...approvedState, comments: [comment(6, 'colleague')] })

      expect(report(await watch(sandbox, failing)).event).toBe('checks-failed')
      expect(report(await watch(sandbox, approved)).event).toBe('commented')
    })

    test.each([
      ['conflict', { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }],
      ['behind', { mergeStateStatus: 'BEHIND' }],
      ['checks-failed', { checks: [check('Checks', 'FAILURE', true)], rollup: 'FAILURE' }],
    ])('an approved pull request that is stuck is `%s`, not `approved`', async (event, stuck) => {
      const result = report(await watch(sandbox, pullRequest({ ...approvedState, ...stuck })))

      expect(result.event).toBe(event)
      expect(result.review_decision).toBe('APPROVED')
    })
  })
})
