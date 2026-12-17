// Running repo-apply against a stubbed GitHub, and reading back what it sent.

import { join } from 'node:path'
import {
  type Answer,
  at,
  baselineRepo,
  baselineRuleset,
  type GitHubRequest,
  githubRequests,
  REPO,
  type Routes,
  rulesAt,
  rulesFor,
  stubGitHub,
} from './github.ts'
import { MAINTAINER_SCRIPTS } from './plugins.ts'
import type { RunResult, Sandbox } from './sandbox.ts'

export const REPO_APPLY = join(MAINTAINER_SCRIPTS, 'repo-apply')

export const ADMIN = { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }
/** An admin the rules aren't applied to at all, where `always` makes them ask for a bypass. */
export const EXEMPT_ADMIN = { ...ADMIN, bypass_mode: 'exempt' }

export const REFUSED: Answer = {
  status: 403,
  body: { message: 'Resource not accessible by personal access token', status: '403' },
}

export type Rule = { type: string; parameters?: Record<string, unknown> }

export interface TestRuleset {
  id: number
  name: string
  rules: Rule[]
  [key: string]: unknown
}

/** Runs repo-apply in a session where gh would otherwise act as the bot. */
export function repoApply(sandbox: Sandbox, routes: Routes, args: string[]): Promise<RunResult> {
  stubGitHub(sandbox, routes)
  return sandbox.run([REPO_APPLY, '--repo', REPO, ...args], {
    env: { GH_TOKEN: 'ghs_the-bots-token' },
  })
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

export function rule(body: Record<string, unknown>, type: string): Rule {
  const found = (body.rules as Rule[]).find((entry) => entry.type === type)
  if (found === undefined) throw new Error(`no ${type} rule`)
  return found
}

export function types(body: Record<string, unknown>): string[] {
  return (body.rules as Rule[]).map((entry) => entry.type)
}

export function contexts(body: Record<string, unknown>): string[] {
  const checks = rule(body, 'required_status_checks').parameters?.required_status_checks
  return (checks as Array<{ context: string }>).map((entry) => entry.context)
}

/**
 * A repository whose `branch` is covered by the given rulesets and by nothing else.
 * The other branch of the release flow keeps its baseline rulesets. `elsewhere` are
 * rulesets the repository also has, which GitHub doesn't apply to `branch`.
 */
export function covering(
  branch: 'dev' | 'main',
  rulesets: TestRuleset[],
  elsewhere: TestRuleset[] = [],
): Routes {
  const routes = baselineRepo()
  const kept =
    branch === 'dev'
      ? [baselineRuleset('main.json', 2), baselineRuleset('main-updates.json', 3)]
      : [baselineRuleset('default-branch.json', 1)]
  for (const id of [1, 2, 3]) delete routes[at(`rulesets/${id}`)]
  for (const ruleset of kept) routes[at(`rulesets/${ruleset.id}`)] = { body: ruleset }
  routes[at('rulesets?includes_parents=false&per_page=100')] = {
    body: [...kept, ...rulesets, ...elsewhere].map(({ id, name, enforcement, target }) => ({
      id,
      name,
      target: target ?? 'branch',
      enforcement: enforcement ?? 'active',
    })),
  }
  for (const ruleset of [...rulesets, ...elsewhere]) {
    routes[at(`rulesets/${ruleset.id}`)] = { body: ruleset }
    routes[on('PUT', `rulesets/${ruleset.id}`)] = { body: ruleset }
  }
  routes[rulesAt(branch)] = {
    body: rulesets
      .filter((ruleset) => (ruleset.enforcement ?? 'active') === 'active')
      .flatMap((ruleset) => rulesFor(ruleset)),
  }
  routes[on('POST', 'rulesets')] = { body: { id: 9 } }
  return routes
}

/** A ruleset someone set up before the toolkit, which names the branches it covers. */
export function legacy(
  id: number,
  name: string,
  rules: Rule[],
  extra: Record<string, unknown> = {},
): TestRuleset {
  return {
    id,
    name,
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['refs/heads/dev'], exclude: [] } },
    bypass_actors: [],
    rules,
    ...extra,
  }
}
