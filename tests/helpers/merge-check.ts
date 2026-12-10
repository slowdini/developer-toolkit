// Runs merge-check against a stubbed GitHub: a pull request as GitHub's GraphQL API
// describes it, and the rules, rulesets and collaborators of its repository.

import { expect } from 'bun:test'
import { join } from 'node:path'
import {
  type Answer,
  at,
  baselineRuleset,
  REPO,
  type Routes,
  rulesAt,
  rulesFor,
  stubGitHub,
} from './github.ts'
import { DEV_SCRIPTS } from './plugins.ts'
import { HEAD, NUMBER, OWNER_LOGIN, URL } from './pull-request.ts'
import { createSandbox, type RunResult, type Sandbox } from './sandbox.ts'

export const MERGE_CHECK = join(DEV_SCRIPTS, 'merge-check')
/** GitHub Actions, as a required check names the app that has to report it. */
export const ACTIONS = 15368

/** What merge-check prints. */
export interface MergeCheckReport {
  number: number
  url: string
  base: string
  head_oid: string
  author: string | null
  approval: { required: number | null; code_owners: boolean | null }
  other_approvers: number | null
  bypass: 'always' | 'pull_requests_only' | 'exempt' | 'never' | null
  unmet: string[]
  unknown: string[]
  ready_but_for_approval: boolean
  bypass_command: string | null
}

/** One entry of the pull request's checks: a check run, or a commit status. */
export type Context =
  | {
      __typename: 'CheckRun'
      name: string
      status: string
      conclusion: string | null
      databaseId?: number
      startedAt?: string | null
      checkSuite?: {
        app: { databaseId: number } | null
        workflowRun: { event: string; workflow: { name: string } } | null
      }
    }
  | { __typename: 'StatusContext'; context: string; state: string }

/**
 * A finished check run, or a running one when `conclusion` is null. It comes from GitHub
 * Actions, in workflow `CI`, started by a `pull_request` event, unless told otherwise.
 */
export function checkRun(
  name: string,
  conclusion: string | null,
  {
    id,
    startedAt,
    app = ACTIONS,
    workflow = 'CI',
    event = 'pull_request',
  }: { id?: number; startedAt?: string; app?: number; workflow?: string; event?: string } = {},
): Context {
  return {
    __typename: 'CheckRun',
    name,
    status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion,
    ...(id === undefined ? {} : { databaseId: id }),
    ...(startedAt === undefined ? {} : { startedAt }),
    checkSuite: { app: { databaseId: app }, workflowRun: { event, workflow: { name: workflow } } },
  }
}

export function statusContext(context: string, state: string): Context {
  return { __typename: 'StatusContext', context, state }
}

export interface PullRequestState {
  state: string
  isDraft: boolean
  mergeable: string
  baseRefName: string
  /** Each writer's newest approval or request for changes. */
  opinionated: Array<{ state: string; author: { login: string } }>
  /** Whether each review thread is resolved. */
  threads: boolean[]
  /** How many review threads it has. `threads.length` when it isn't set. */
  threadCount?: number
  /** null for a commit with no checks at all. */
  contexts: Context[] | null
  /** True when the pull request has more checks than one page holds. */
  moreChecks: boolean
  mergeCommitAllowed: boolean
  squashMergeAllowed: boolean
  rebaseMergeAllowed: boolean
}

/**
 * GitHub's answer to merge-check's query: an open pull request into `dev`, opened as the
 * owner, with its one check passing and nothing else in its way. A test changes what it
 * is about.
 */
export function pullRequestAnswer(overrides: Partial<PullRequestState> = {}): Answer {
  const pr: PullRequestState = {
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    baseRefName: 'dev',
    opinionated: [],
    threads: [],
    contexts: [checkRun('Checks', 'SUCCESS', { id: 1 })],
    moreChecks: false,
    mergeCommitAllowed: true,
    squashMergeAllowed: true,
    rebaseMergeAllowed: true,
    ...overrides,
  }
  return {
    body: {
      data: {
        repository: {
          mergeCommitAllowed: pr.mergeCommitAllowed,
          squashMergeAllowed: pr.squashMergeAllowed,
          rebaseMergeAllowed: pr.rebaseMergeAllowed,
          pullRequest: {
            number: NUMBER,
            url: URL,
            state: pr.state,
            isDraft: pr.isDraft,
            mergeable: pr.mergeable,
            baseRefName: pr.baseRefName,
            headRefOid: HEAD,
            author: { login: OWNER_LOGIN },
            latestOpinionatedReviews: { nodes: pr.opinionated },
            reviewThreads: {
              totalCount: pr.threadCount ?? pr.threads.length,
              nodes: pr.threads.map((isResolved) => ({ isResolved })),
            },
            statusCheckRollup:
              pr.contexts === null
                ? null
                : { contexts: { pageInfo: { hasNextPage: pr.moreChecks }, nodes: pr.contexts } },
          },
        },
      },
    },
  }
}

/**
 * A repository on the baseline, where the owner may bypass the rules of `dev` and nobody
 * else has write access. Classic protection has no route, so the stub answers 404: none.
 */
export function mergeCheckRoutes(answer = pullRequestAnswer()): Routes {
  const ruleset = baselineRuleset('default-branch.json', 1)
  return {
    'POST graphql': answer,
    [rulesAt('dev')]: { body: rulesFor(ruleset) },
    [at('rulesets/1')]: { body: { ...ruleset, current_user_can_bypass: 'always' } },
    [at('collaborators?permission=push&per_page=100')]: {
      body: [{ login: OWNER_LOGIN, type: 'User' }],
    },
  }
}

interface Rule {
  type: string
  parameters?: Record<string, unknown>
  ruleset_id: number
  ruleset_source_type: string
}

/**
 * Merges `parameters` into the rule of `type` from ruleset `rulesetId` in the rules of
 * `dev`, or adds that rule. The rule gets a new parameters object, because `rulesFor`
 * shares the old one with the ruleset's own route.
 */
export function setRule(
  routes: Routes,
  type: string,
  parameters: Record<string, unknown> = {},
  rulesetId = 1,
): void {
  const rules = routes[rulesAt('dev')]?.body as Rule[]
  const index = rules.findIndex((rule) => rule.type === type && rule.ruleset_id === rulesetId)
  const rule = rules[index]
  if (rule === undefined) {
    rules.push({ type, parameters, ruleset_id: rulesetId, ruleset_source_type: 'Repository' })
  } else {
    rules[index] = { ...rule, parameters: { ...rule.parameters, ...parameters } }
  }
}

/** A sandbox in which the script's wait between reads takes no time. */
export function mergeCheckSandbox(): Sandbox {
  const sandbox = createSandbox()
  sandbox.stub('sleep', '')
  return sandbox
}

/** Runs merge-check on the pull request, in a session where gh would otherwise act as the bot. */
export async function check(
  sandbox: Sandbox,
  routes: Routes,
  ...args: string[]
): Promise<RunResult> {
  stubGitHub(sandbox, routes)
  return sandbox.run([MERGE_CHECK, '--repo', REPO, ...args, String(NUMBER)], {
    env: { GH_TOKEN: 'ghs_the-bots-token' },
  })
}

/** The report of a run that could read the pull request. */
export function report(result: RunResult): MergeCheckReport {
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout)
}
