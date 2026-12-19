// Runs pr-watch against a stubbed GitHub, and reads what it prints.

import { expect } from 'bun:test'
import { join } from 'node:path'
import { type Answer, REPO, type Routes, stubGitHub } from './github.ts'
import { DEV_SCRIPTS } from './plugins.ts'
import { BASE, type BaseCheck, check, HEAD, NUMBER, review } from './pull-request.ts'
import { createSandbox, type RunResult, type Sandbox } from './sandbox.ts'

export const PR_WATCH = join(DEV_SCRIPTS, 'pr-watch')

/** What pr-watch prints. */
export interface Report {
  event: string
  number: number
  url: string
  head_oid: string
  is_draft: boolean
  review_decision: string
  merge_state: string
  auto_merge: boolean
  /** The number of commits of its base that the head lacks, and null when nothing was compared. */
  behind_by: number | null
  comments_through: string | null
  review: { author: string; submitted_at: string } | null
  comments: Array<{ author: string; is_bot: boolean; at: string; quiet?: boolean }>
  checks: {
    failed: Array<{ name: string; conclusion: string; required: boolean; quiet?: boolean }>
    pending: string[]
  }
  /** The checks on the commit the base branch is at, of the runs a push started. */
  base: {
    oid: string | null
    failed: Array<{ name: string; run_id: number | null }>
    pending: Array<{ name: string; run_id: number | null }>
  }
}

/** A sandbox in which the script's wait between looks takes no time. */
export function watchSandbox(): Sandbox {
  const sandbox = createSandbox()
  sandbox.stub('sleep', '')
  return sandbox
}

/** Watches the pull request that GitHub describes with `answer`. */
export async function watch(
  sandbox: Sandbox,
  answer: Answer,
  ...options: string[]
): Promise<RunResult> {
  return watchWith(sandbox, answer, {}, ...options)
}

/**
 * Watches like `watch`, with more routes for GitHub to answer, such as the comparison of the
 * head with its base. A route that isn't given answers 404.
 */
export async function watchWith(
  sandbox: Sandbox,
  answer: Answer,
  routes: Routes,
  ...options: string[]
): Promise<RunResult> {
  stubGitHub(sandbox, { ...routes, 'POST graphql': answer })
  return sandbox.run([PR_WATCH, '--repo', REPO, ...options, String(NUMBER)])
}

/** The path of the comparison that tells how many commits of its base the head lacks. */
export const COMPARE_PATH = `repos/${REPO}/compare/${BASE}...${HEAD}`

/**
 * The route that answers that comparison: the head lacks `behindBy` commits, or what `answer`
 * says, such as an HTTP error.
 */
export function comparison(behindBy: number | Answer): Routes {
  const answer = typeof behindBy === 'number' ? { body: { behind_by: behindBy } } : behindBy
  return { [`GET ${COMPARE_PATH}`]: answer }
}

/** The report of a watch that ended with an event. */
export function report(result: RunResult): Report {
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout)
}

/** The event of a watch that looks once and gives up: `timeout` when nothing needs doing. */
export async function atOnce(
  sandbox: Sandbox,
  answer: Answer,
  ...options: string[]
): Promise<string> {
  return report(await watch(sandbox, answer, '--timeout', '0', ...options)).event
}

/**
 * A check run on the commit the base branch is at, of the workflow run `runId` that `event`
 * started, or a running one when `conclusion` is null.
 */
export function baseRun(
  name: string,
  conclusion: string | null,
  { runId = 700, event = 'push' }: { runId?: number; event?: string } = {},
): BaseCheck {
  return {
    name,
    status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion,
    checkSuite: { workflowRun: { event, databaseId: runId } },
  }
}

/** A base whose own `Checks` failed after a push, in workflow run 700. */
export const redBase = { baseChecks: [baseRun('Checks', 'FAILURE')] }
/** The commit the base branch is at once a fix for it has merged. */
export const FIXED_BASE = 'fed9876fed9876fed9876fed9876fed9876fed98'
/** The base once a fix merged into it and its `Checks` passed, in workflow run 701. */
export const greenBase = {
  baseOid: FIXED_BASE,
  baseChecks: [baseRun('Checks', 'SUCCESS', { runId: 701 })],
}
/** A pull request whose required `Checks` failed. */
export const failingChecks = { checks: [check('Checks', 'FAILURE', true)], rollup: 'FAILURE' }

/** An approved pull request's review state, to spread into `pullRequest`. */
export const approvedState = { reviewDecision: 'APPROVED', reviews: [review('APPROVED', 5)] }
/** The state of a pull request that has changes requested, without the review itself. */
export const requested = { reviewDecision: 'CHANGES_REQUESTED', mergeStateStatus: 'BLOCKED' }
