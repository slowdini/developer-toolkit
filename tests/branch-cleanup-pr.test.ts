// branch-cleanup with --pr, which looks at the branch of one pull request.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  branch,
  cleanup,
  clone,
  github,
  inClone,
  listOne,
  onePull,
  onOrigin,
  openFrom,
  type PullRequest,
  worktree,
} from './helpers/branches.ts'
import { at, githubRequests } from './helpers/github.ts'
import { gitIn, type ReleaseRepo } from './helpers/release.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox
let repo: ReleaseRepo

beforeEach(async () => {
  sandbox = createSandbox()
  repo = await clone(sandbox)
})

afterEach(() => {
  sandbox.cleanup()
})

describe('one pull request', () => {
  // fix-a and fix-b both merged, so a full list holds both.
  async function twoMerged(): Promise<PullRequest[]> {
    const a = await branch(sandbox, repo, 'fix-a')
    const b = await branch(sandbox, repo, 'fix-b')
    return [
      { number: 7, ref: 'fix-a', sha: a, state: 'merged' },
      { number: 8, ref: 'fix-b', sha: b, state: 'merged' },
    ]
  }

  test('lists its branch and worktree, and nothing of another that merged', async () => {
    const pulls = await twoMerged()
    const path = await worktree(sandbox, repo, 'fix-a')
    await worktree(sandbox, repo, 'fix-b')
    await branch(sandbox, repo, 'unfinished')

    const report = await listOne(sandbox, repo, 7, pulls)

    const why = 'pull request #7 merged'
    const sha = pulls[0]?.sha
    expect(report.remote).toEqual([{ name: 'fix-a', sha: sha ?? '', why }])
    expect(report.local).toEqual([
      { name: 'fix-a', sha: sha ?? '', why, gone: false, worktree: path },
    ])
    expect(report.worktrees).toEqual([{ path, branch: 'fix-a', why, ignored: [] }])
    expect(report.kept).toEqual([])
  })

  test('asks GitHub about that pull request and its branch alone', async () => {
    await listOne(sandbox, repo, 7, await twoMerged())

    expect(githubRequests(sandbox).map((request) => `${request.method} ${request.path}`)).toEqual([
      at(''),
      at('pulls/7'),
      openFrom('fix-a'),
    ])
  })

  test('keeps a branch that moved after it merged', async () => {
    await branch(sandbox, repo, 'fix-a')
    const merged = await gitIn(sandbox, repo.dir, 'rev-parse', 'fix-a~1')

    const report = await listOne(sandbox, repo, 7, [
      { number: 7, ref: 'fix-a', sha: merged, state: 'merged' },
    ])

    const why = 'it has commits from after pull request #7 merged'
    expect(report.remote).toEqual([])
    expect(report.local).toEqual([])
    expect(report.kept).toEqual([
      { where: 'remote', name: 'fix-a', why },
      { where: 'local', name: 'fix-a', why },
    ])
  })

  test('keeps a branch that another pull request has in review', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')

    const report = await listOne(sandbox, repo, 7, [
      { number: 7, ref: 'fix-a', sha, state: 'merged' },
      { number: 9, ref: 'fix-a', sha, state: 'open' },
    ])

    expect(report.remote).toEqual([])
    expect(report.local).toEqual([])
    expect(report.kept[0]?.why).toBe('pull request #9 is open')
  })

  test('lists nothing for a release pull request, whose branch is dev', async () => {
    const sha = await gitIn(sandbox, repo.dir, 'rev-parse', 'dev')

    const report = await listOne(sandbox, repo, 7, [
      { number: 7, ref: 'dev', sha, state: 'merged' },
    ])

    expect(report.remote).toEqual([])
    expect(report.local).toEqual([])
    expect(report.worktrees).toEqual([])
    expect(report.kept).toEqual([])
  })

  test('names the worktree it runs in as what keeps the branch', async () => {
    const pulls = await twoMerged()
    const path = await worktree(sandbox, repo, 'fix-a')

    const report = await listOne(sandbox, repo, 7, pulls, path)

    expect(report.local).toEqual([])
    expect(report.worktrees).toEqual([])
    expect(report.kept).toEqual([
      {
        where: 'local',
        name: 'fix-a',
        why: `it is checked out in the worktree you are in, ${path}`,
      },
    ])
  })

  test.each([
    ['open', "pull request #7 hasn't merged"],
    ['closed', "pull request #7 hasn't merged"],
  ] as const)('stops for one that is %s', async (state, message) => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const routes = onePull(7, [{ number: 7, ref: 'fix-a', sha, state }])

    const result = await cleanup(sandbox, repo, ['list', '--pr', '7'], routes)

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(message)
    expect(result.stdout).toBe('')
  })

  test('stops for one from a fork, which says nothing about a branch here', async () => {
    const sha = await branch(sandbox, repo, 'patch-1')
    const routes = onePull(7, [
      { number: 7, ref: 'patch-1', sha, state: 'merged', fork: 'someone/widgets' },
    ])

    const result = await cleanup(sandbox, repo, ['list', '--pr', '7'], routes)

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("pull request #7's branch isn't in acme/widgets")
    expect(result.stdout).toBe('')
  })

  test("stops when there is no such pull request, or when it can't be read", async () => {
    const missing = await cleanup(sandbox, repo, ['list', '--pr', '7'], github())
    const unread = await cleanup(sandbox, repo, ['list', '--pr', '7'], {
      ...github(),
      [at('pulls/7')]: { status: 502 },
    })

    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('acme/widgets has no pull request #7')
    expect(unread.code).toBe(1)
    expect(unread.stderr).toContain("couldn't read pull request #7 of acme/widgets (HTTP 502)")
  })

  test("stops when it can't tell whether the branch is in review again", async () => {
    const pulls = await twoMerged()

    const result = await cleanup(sandbox, repo, ['list', '--pr', '7'], {
      ...onePull(7, pulls),
      [openFrom('fix-a')]: { status: 502 },
    })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("couldn't read the pull requests")
    expect(result.stdout).toBe('')
  })

  test.each(['0', 'fix-a', '7x'])('takes a number, not %s', async (value) => {
    const result = await cleanup(sandbox, repo, ['list', '--pr', value], github())

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`--pr takes the number of a pull request. Got: ${value}`)
  })

  test('deletes what the pull request left behind', async () => {
    const pulls = await twoMerged()
    const path = await worktree(sandbox, repo, 'fix-a')

    const result = await cleanup(
      sandbox,
      repo,
      ['delete', '--pr', '7', '--remote', 'fix-a', '--local', 'fix-a', '--worktree', path],
      onePull(7, pulls),
    )

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(await onOrigin(sandbox, repo)).toEqual(['dev', 'fix-b', 'main'])
    expect(await inClone(sandbox, repo)).toEqual(['dev', 'fix-b'])
  })

  test('leaves the worktree it runs in, also when it is named', async () => {
    const pulls = await twoMerged()
    const path = await worktree(sandbox, repo, 'fix-a')

    const result = await cleanup(
      sandbox,
      repo,
      ['delete', '--pr', '7', '--local', 'fix-a', '--worktree', path],
      onePull(7, pulls),
      path,
    )

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`the worktree at ${path} stays: you are in it`)
    expect(await inClone(sandbox, repo)).toEqual(['dev', 'fix-a', 'fix-b'])
  })

  test('deletes nothing when a name belongs to another pull request', async () => {
    const pulls = await twoMerged()
    const path = await worktree(sandbox, repo, 'fix-b')

    const result = await cleanup(
      sandbox,
      repo,
      [
        ...['delete', '--pr', '7', '--local', 'fix-a'],
        ...['--remote', 'fix-b', '--local', 'fix-b', '--worktree', path],
      ],
      onePull(7, pulls),
    )

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(
      "`fix-b` on origin stays: it isn't the branch of pull request #7",
    )
    expect(result.stderr).toContain(
      "the local branch `fix-b` stays: it isn't the branch of pull request #7",
    )
    expect(result.stderr).toContain(
      `the worktree at ${path} stays: it is not a worktree of pull request #7 that can be removed`,
    )
    expect(result.stderr).toContain('Nothing was deleted')
    expect(await inClone(sandbox, repo)).toEqual(['dev', 'fix-a', 'fix-b'])
    expect(await onOrigin(sandbox, repo)).toEqual(['dev', 'fix-a', 'fix-b', 'main'])
  })
})
