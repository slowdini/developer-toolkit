// A pull request as GitHub's GraphQL API describes it to pr-watch, to answer the stubbed
// `gh api graphql` with.

import type { Answer } from './github.ts'
import { REPO } from './github.ts'

/** The pull request's author, as GraphQL names a GitHub App: without `[bot]`. */
export const BOT_LOGIN = 'widgets-bot'
export const OWNER_LOGIN = 'owner'
/** A GitHub App that reviews pull requests on its own, as GraphQL names it. */
export const REVIEW_BOT_LOGIN = 'review-bot'
export const NUMBER = 41
export const HEAD = 'abc1234abc1234abc1234abc1234abc1234abc12'
/** The commit the pull request's base branch is at. */
export const BASE = 'def5678def5678def5678def5678def5678def56'
export const URL = `https://github.com/${REPO}/pull/${NUMBER}`

/** A time on one day, `minutes` after ten o'clock, in the form GitHub prints. */
export function at(minutes: number): string {
  return `2026-12-06T10:${String(minutes).padStart(2, '0')}:00Z`
}

/** GraphQL's `__typename` is `Bot` for a GitHub App and `User` for a person. */
export interface Author {
  login: string
  __typename?: 'Bot' | 'User'
}

export interface Review {
  state: string
  submittedAt: string | null
  author: Author | null
  /** The line comments the review carries. A review without the field says nothing about them. */
  comments?: { totalCount: number }
}

export interface Comment {
  createdAt: string
  author: Author | null
}

export type Check =
  | {
      __typename: 'CheckRun'
      name: string
      status: string
      conclusion: string | null
      isRequired: boolean
      /** What tells one run of a check from another. A check that isn't from GitHub Actions has none. */
      databaseId?: number
      startedAt?: string | null
      checkSuite?: { workflowRun: { event: string; workflow: { name: string } } | null }
    }
  | { __typename: 'StatusContext'; context: string; state: string; isRequired: boolean }

export function review(state: string, minutes: number | null, login = OWNER_LOGIN): Review {
  return { state, submittedAt: minutes === null ? null : at(minutes), author: { login } }
}

export function comment(minutes: number, login = BOT_LOGIN): Comment {
  return { createdAt: at(minutes), author: { login } }
}

/** A review from the review bot. */
export function botReview(state: string, minutes: number): Review {
  return { state, submittedAt: at(minutes), author: { login: REVIEW_BOT_LOGIN, __typename: 'Bot' } }
}

export type CheckRun = Extract<Check, { __typename: 'CheckRun' }>

/** A finished check run, or a running one when `conclusion` is null. */
export function check(name: string, conclusion: string | null, isRequired = false): CheckRun {
  return {
    __typename: 'CheckRun',
    name,
    status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion,
    isRequired,
  }
}

/**
 * A check run of a GitHub Actions workflow, as GraphQL describes it. Two runs with the same
 * name, `workflow` and `event` are runs of one check, and the one with the higher `id` is
 * the later.
 */
export function run(
  name: string,
  conclusion: string | null,
  isRequired = false,
  {
    id,
    workflow = 'CI',
    event = 'pull_request',
  }: { id?: number; workflow?: string; event?: string } = {},
): CheckRun {
  return {
    __typename: 'CheckRun',
    name,
    status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion,
    isRequired,
    ...(id === undefined ? {} : { databaseId: id }),
    checkSuite: { workflowRun: { event, workflow: { name: workflow } } },
  }
}

/**
 * A check run on the commit the base branch is at, as pr-watch's query describes it: what
 * the check run says, and the workflow run that made it. Any other kind of check there,
 * such as a commit status, has none of these fields.
 */
export interface BaseCheck {
  name?: string
  status?: string
  conclusion?: string | null
  checkSuite?: { workflowRun: { event: string; databaseId: number } | null }
}

export function status(context: string, state: string, isRequired = false): Check {
  return { __typename: 'StatusContext', context, state, isRequired }
}

export interface PullRequest {
  state: string
  isDraft: boolean
  reviewDecision: string | null
  mergeable: string
  mergeStateStatus: string
  autoMerge: boolean
  reviews: Review[]
  /** What GitHub counts: each writer's newest approval or request. Worked out from `reviews` when it isn't given. */
  opinionated?: Review[]
  comments: Comment[]
  /** null for a commit with no checks at all. */
  checks: Check[] | null
  /** The state GitHub sums the checks up as. */
  rollup: string
  /** True when the pull request has more checks than one page holds. */
  moreChecks: boolean
  /** The commit the base branch is at. `null` gives a pull request whose base GitHub can't name. */
  baseOid?: string | null
  /** The checks on the commit the base branch is at. Without it, that commit has none. */
  baseChecks?: BaseCheck[]
}

function opinionated(reviews: Review[]): Review[] {
  const newest = new Map<string, Review>()
  for (const one of reviews) {
    if (one.submittedAt === null || one.author === null) continue
    if (one.state !== 'APPROVED' && one.state !== 'CHANGES_REQUESTED' && one.state !== 'DISMISSED')
      continue
    newest.set(one.author.login, one)
  }
  return [...newest.values()].filter((one) => one.state !== 'DISMISSED')
}

/**
 * The answer for an open pull request from the bot that waits for the owner's approval,
 * with auto-merge set and its one required check passing. A test changes what it is about.
 */
export function pullRequest(overrides: Partial<PullRequest> = {}): Answer {
  const pr: PullRequest = {
    state: 'OPEN',
    isDraft: false,
    reviewDecision: 'REVIEW_REQUIRED',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'BLOCKED',
    autoMerge: true,
    reviews: [],
    comments: [],
    checks: [check('Checks', 'SUCCESS', true)],
    rollup: 'SUCCESS',
    moreChecks: false,
    ...overrides,
  }
  const baseOid = pr.baseOid === undefined ? BASE : pr.baseOid
  return {
    body: {
      data: {
        repository: {
          pullRequest: {
            number: NUMBER,
            url: URL,
            state: pr.state,
            isDraft: pr.isDraft,
            reviewDecision: pr.reviewDecision,
            mergeable: pr.mergeable,
            mergeStateStatus: pr.mergeStateStatus,
            headRefOid: HEAD,
            baseRef:
              baseOid === null
                ? null
                : {
                    target: {
                      oid: baseOid,
                      statusCheckRollup:
                        pr.baseChecks === undefined ? null : { contexts: { nodes: pr.baseChecks } },
                    },
                  },
            author: { login: BOT_LOGIN },
            autoMergeRequest: pr.autoMerge ? { enabledAt: at(0) } : null,
            reviews: { nodes: pr.reviews },
            latestOpinionatedReviews: { nodes: pr.opinionated ?? opinionated(pr.reviews) },
            comments: { nodes: pr.comments },
            statusCheckRollup:
              pr.checks === null
                ? null
                : {
                    state: pr.rollup,
                    contexts: { pageInfo: { hasNextPage: pr.moreChecks }, nodes: pr.checks },
                  },
          },
        },
      },
    },
  }
}

/** What GitHub answers for a pull request number the repository doesn't have. */
export function noSuchPullRequest(): Answer {
  return {
    status: 400,
    body: {
      data: { repository: { pullRequest: null } },
      errors: [{ type: 'NOT_FOUND', path: ['repository', 'pullRequest'], message: 'Not found' }],
    },
  }
}

/** One answer per look, in order. The last one is given from then on. */
export function looks(first: Answer, ...rest: Answer[]): Answer {
  const [next, ...after] = rest
  return next === undefined ? first : { ...first, later: looks(next, ...after) }
}

/** The same answer for `times` looks, then the rest. */
export function repeated(answer: Answer, times: number, ...rest: Answer[]): Answer {
  const [next, ...after] = rest
  return next === undefined ? answer : { ...answer, times, later: looks(next, ...after) }
}
