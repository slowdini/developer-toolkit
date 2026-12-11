// Runs pr-watch against a stubbed GitHub, and reads what it prints.

import { expect } from 'bun:test'
import { join } from 'node:path'
import { type Answer, REPO, stubGitHub } from './github.ts'
import { DEV_SCRIPTS } from './plugins.ts'
import { NUMBER, review } from './pull-request.ts'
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
  comments_through: string | null
  review: { author: string; submitted_at: string } | null
  comments: Array<{ author: string; is_bot: boolean; at: string; quiet?: boolean }> | null
  checks: {
    failed: Array<{ name: string; conclusion: string; required: boolean; quiet?: boolean }>
    pending: string[]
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
  stubGitHub(sandbox, { 'POST graphql': answer })
  return sandbox.run([PR_WATCH, '--repo', REPO, ...options, String(NUMBER)])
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

/** An approved pull request's review state, to spread into `pullRequest`. */
export const approvedState = { reviewDecision: 'APPROVED', reviews: [review('APPROVED', 5)] }
/** The state of a pull request that has changes requested, without the review itself. */
export const requested = { reviewDecision: 'CHANGES_REQUESTED', mergeStateStatus: 'BLOCKED' }
