// A clone with a real origin, and a stubbed GitHub that knows its pull requests, for
// branch-cleanup.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { at, REPO, type Routes, stubGitHub } from './github.ts'
import { DEV_SCRIPTS } from './plugins.ts'
import { gitIn, type ReleaseRepo, releaseRepo } from './release.ts'
import type { RunResult, Sandbox } from './sandbox.ts'

export const BRANCH_CLEANUP = join(DEV_SCRIPTS, 'branch-cleanup')

export interface PullRequest {
  number: number
  ref: string
  sha: string
  state: 'open' | 'merged' | 'closed'
  /** The repository the branch is in, when it isn't this one. */
  fork?: string
}

export interface Entry {
  name: string
  sha: string
  why: string
  gone?: boolean
  worktree?: string | null
}

export interface Report {
  repo: string
  default_branch: string
  remote: Entry[]
  local: Entry[]
  worktrees: { path: string; branch: string | null; why: string; ignored: string[] }[]
  kept: { where: 'remote' | 'local' | 'worktree'; name: string; why: string }[]
}

/** A clone on `dev` whose origin has `dev` and `main`. */
export function clone(sandbox: Sandbox): Promise<ReleaseRepo> {
  return releaseRepo(sandbox)
}

/**
 * Makes branch `name` from `dev` with one commit of its own and comes back to `dev`.
 * Returns the branch's commit.
 */
export async function branch(
  sandbox: Sandbox,
  repo: ReleaseRepo,
  name: string,
  options: { push?: boolean } = {},
): Promise<string> {
  await gitIn(sandbox, repo.dir, 'switch', '-q', '-c', name, 'dev')
  writeFileSync(join(repo.dir, `${name.replace(/\//g, '-')}.txt`), `${name}\n`)
  await gitIn(sandbox, repo.dir, 'add', '-A')
  await gitIn(sandbox, repo.dir, 'commit', '-q', '-m', `Work on ${name}`)
  if (options.push !== false) await gitIn(sandbox, repo.dir, 'push', '-q', '-u', 'origin', name)
  const sha = await gitIn(sandbox, repo.dir, 'rev-parse', 'HEAD')
  await gitIn(sandbox, repo.dir, 'switch', '-q', 'dev')
  return sha
}

/** Checks branch `name` out in a worktree of its own, outside the clone, and returns its path. */
export async function worktree(sandbox: Sandbox, repo: ReleaseRepo, name: string): Promise<string> {
  const path = join(sandbox.home, `wt-${name}`)
  await gitIn(sandbox, repo.dir, 'worktree', 'add', '-q', path, name)
  return path
}

/** Merges `name` into `dev` with a merge commit and pushes `dev`. */
export async function mergeIntoDev(sandbox: Sandbox, repo: ReleaseRepo, name: string) {
  await gitIn(sandbox, repo.dir, 'merge', '-q', '--no-ff', '-m', `Merge ${name}`, name)
  await gitIn(sandbox, repo.dir, 'push', '-q', 'origin', 'dev')
}

function asGitHub(pull: PullRequest) {
  return {
    number: pull.number,
    state: pull.state === 'open' ? 'open' : 'closed',
    merged_at: pull.state === 'merged' ? '2026-11-30T10:00:00Z' : null,
    head: { ref: pull.ref, sha: pull.sha, repo: { full_name: pull.fork ?? REPO } },
  }
}

export const OPEN = `GET repos/${REPO}/pulls?state=open&per_page=100`
export const CLOSED = `GET repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=100`

/** The route that lists the open pull requests from branch `ref` of this repository. */
export function openFrom(ref: string): string {
  return at(`pulls?state=open&head=acme:${ref}&per_page=100`)
}

/**
 * What GitHub answers about pull request `number` alone, and about the open ones from its
 * branch. It answers for no list of pull requests, so a script that asks for one fails.
 */
export function onePull(number: number, pulls: PullRequest[]): Routes {
  const pull = pulls.find((each) => each.number === number)
  if (pull === undefined) throw new Error(`no pull request ${number} to answer about`)
  return {
    [at('')]: { body: { full_name: REPO, default_branch: 'dev' } },
    [at(`pulls/${number}`)]: { body: asGitHub(pull) },
    [openFrom(pull.ref)]: {
      body: pulls.filter((each) => each.state === 'open' && each.ref === pull.ref).map(asGitHub),
    },
  }
}

/** What GitHub answers for a repository with these pull requests. */
export function github(pulls: PullRequest[] = []): Routes {
  return {
    [`GET repos/${REPO}`]: { body: { full_name: REPO, default_branch: 'dev' } },
    [OPEN]: { body: pulls.filter((pull) => pull.state === 'open').map(asGitHub) },
    [CLOSED]: { body: pulls.filter((pull) => pull.state !== 'open').map(asGitHub) },
  }
}

export function cleanup(
  sandbox: Sandbox,
  repo: ReleaseRepo,
  args: string[],
  routes: Routes,
  cwd: string = repo.dir,
): Promise<RunResult> {
  stubGitHub(sandbox, routes)
  return sandbox.run([BRANCH_CLEANUP, ...args, '--repo', REPO], {
    cwd,
    env: { GH_TOKEN: 'ghs_bot' },
  })
}

/** Runs `branch-cleanup list` and parses what it prints. */
export async function list(
  sandbox: Sandbox,
  repo: ReleaseRepo,
  pulls: PullRequest[] = [],
): Promise<Report> {
  const result = await cleanup(sandbox, repo, ['list'], github(pulls))
  if (result.code !== 0) throw new Error(`branch-cleanup list failed: ${result.stderr}`)
  return JSON.parse(result.stdout)
}

/** Runs `branch-cleanup list --pr NUMBER` in `cwd`, the clone unless told otherwise. */
export async function listOne(
  sandbox: Sandbox,
  repo: ReleaseRepo,
  number: number,
  pulls: PullRequest[],
  cwd: string = repo.dir,
): Promise<Report> {
  const args = ['list', '--pr', String(number)]
  const result = await cleanup(sandbox, repo, args, onePull(number, pulls), cwd)
  if (result.code !== 0) throw new Error(`branch-cleanup list --pr failed: ${result.stderr}`)
  return JSON.parse(result.stdout)
}

export function names(entries: { name: string }[]): string[] {
  return entries.map((entry) => entry.name).sort()
}

/** The branches the origin has. */
export async function onOrigin(sandbox: Sandbox, repo: ReleaseRepo): Promise<string[]> {
  const refs = await gitIn(
    sandbox,
    repo.origin,
    'for-each-ref',
    '--format=%(refname:short)',
    'refs/heads',
  )
  return refs.split('\n').sort()
}

/** The branches the clone has. */
export async function inClone(sandbox: Sandbox, repo: ReleaseRepo): Promise<string[]> {
  const refs = await gitIn(
    sandbox,
    repo.dir,
    'for-each-ref',
    '--format=%(refname:short)',
    'refs/heads',
  )
  return refs.split('\n').sort()
}
