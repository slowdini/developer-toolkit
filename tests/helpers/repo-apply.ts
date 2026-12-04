// Running repo-apply against a stubbed GitHub, and reading back what it sent.

import { join } from 'node:path'
import { SCRIPTS } from './bot.ts'
import {
  at,
  baselineRepo,
  type GitHubRequest,
  githubRequests,
  REPO,
  type Routes,
  stubGitHub,
} from './github.ts'
import type { RunResult, Sandbox } from './sandbox.ts'

export const REPO_APPLY = join(SCRIPTS, 'repo-apply')

export function repoApply(sandbox: Sandbox, routes: Routes, args: string[]): Promise<RunResult> {
  stubGitHub(sandbox, routes)
  return sandbox.run([REPO_APPLY, '--repo', REPO, ...args])
}

/** The key of a route on the baseline repository for any method. */
export function on(method: string, path: string): string {
  return at(path).replace(/^GET/, method)
}

/** Every request that wasn't a read, oldest first. */
export function writesOf(sandbox: Sandbox): GitHubRequest[] {
  return githubRequests(sandbox).filter((request) => request.method !== 'GET')
}

/** The JSON body of a request. */
export function sent(request: GitHubRequest | undefined): Record<string, unknown> {
  if (request === undefined) throw new Error('no such request')
  return JSON.parse(request.body)
}

/** The baseline repository's routes with the repository's own fields changed. */
export function withRepo(fields: Record<string, unknown>, routes: Routes = baselineRepo()): Routes {
  const repo = routes[at('')]?.body as Record<string, unknown>
  routes[at('')] = { body: { ...repo, ...fields } }
  return routes
}
