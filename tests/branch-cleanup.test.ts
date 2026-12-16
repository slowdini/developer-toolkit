import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  branch,
  CLOSED,
  cleanup,
  clone,
  github,
  inClone,
  list,
  listOne,
  mergeIntoDev,
  names,
  onePull,
  onOrigin,
  openFrom,
  type PullRequest,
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

describe('listing what can go', () => {
  test('lists a branch whose pull request merged and that has not moved since', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    expect(report.default_branch).toBe('dev')
    expect(report.remote).toEqual([{ name: 'fix-a', sha, why: 'pull request #7 merged' }])
    expect(report.local).toEqual([
      { name: 'fix-a', sha, why: 'pull request #7 merged', gone: false, worktree: null },
    ])
    expect(report.kept).toEqual([])
  })

  test('lists a branch without a pull request once the default branch has all of it', async () => {
    await branch(sandbox, repo, 'by-hand')
    await mergeIntoDev(sandbox, repo, 'by-hand')

    const report = await list(sandbox, repo)

    expect(names(report.remote)).toEqual(['by-hand'])
    expect(report.remote[0]?.why).toBe('`dev` has all of its commits')
    expect(names(report.local)).toEqual(['by-hand'])
  })

  test('keeps a branch with an open pull request', async () => {
    const sha = await branch(sandbox, repo, 'in-review')
    await mergeIntoDev(sandbox, repo, 'in-review')

    const report = await list(sandbox, repo, [
      { number: 8, ref: 'in-review', sha, state: 'open' },
      { number: 3, ref: 'in-review', sha, state: 'merged' },
    ])

    expect(report.remote).toEqual([])
    expect(report.local).toEqual([])
    expect(report.kept).toContainEqual({
      where: 'remote',
      name: 'in-review',
      why: 'pull request #8 is open',
    })
  })

  test('keeps a branch that moved after its pull request merged', async () => {
    await branch(sandbox, repo, 'moved')
    const merged = await gitIn(sandbox, repo.dir, 'rev-parse', 'moved~1')

    const report = await list(sandbox, repo, [
      { number: 9, ref: 'moved', sha: merged, state: 'merged' },
    ])

    expect(report.remote).toEqual([])
    expect(report.kept).toContainEqual({
      where: 'remote',
      name: 'moved',
      why: 'it has commits from after pull request #9 merged',
    })
  })

  test('keeps a branch that is in no merged pull request', async () => {
    const sha = await branch(sandbox, repo, 'unfinished')

    const report = await list(sandbox, repo, [
      { number: 4, ref: 'unfinished', sha, state: 'closed' },
    ])

    expect(report.remote).toEqual([])
    expect(report.local).toEqual([])
    expect(report.kept).toEqual([
      { where: 'remote', name: 'unfinished', why: 'its commits are in no merged pull request' },
      { where: 'local', name: 'unfinished', why: 'its commits are in no merged pull request' },
    ])
  })

  test("takes no notice of a fork's pull request from a branch of the same name", async () => {
    const sha = await branch(sandbox, repo, 'patch-1')

    const report = await list(sandbox, repo, [
      { number: 5, ref: 'patch-1', sha, state: 'merged', fork: 'someone/widgets' },
    ])

    expect(report.remote).toEqual([])
  })

  test('never lists the default branch, main, dev or a hotfix branch', async () => {
    const sha = await branch(sandbox, repo, 'hotfix/urgent')
    await mergeIntoDev(sandbox, repo, 'hotfix/urgent')
    await gitIn(sandbox, repo.dir, 'branch', 'main', 'origin/main')

    const report = await list(sandbox, repo, [
      { number: 6, ref: 'hotfix/urgent', sha, state: 'merged' },
    ])

    // main is an ancestor of dev here, which is what "merged" means for any other branch.
    expect(report.remote).toEqual([])
    expect(report.local).toEqual([])
    expect(report.kept).toEqual([])
  })

  test('says when the branch a local one tracked is gone', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    await gitIn(sandbox, repo.dir, 'push', '-q', 'origin', '--delete', 'fix-a')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    expect(report.remote).toEqual([])
    expect(report.local).toEqual([
      { name: 'fix-a', sha, why: 'pull request #7 merged', gone: true, worktree: null },
    ])
  })

  test('keeps the branch that is checked out', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    await gitIn(sandbox, repo.dir, 'switch', '-q', 'fix-a')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    expect(names(report.remote)).toEqual(['fix-a'])
    expect(report.local).toEqual([])
    expect(report.kept).toEqual([{ where: 'local', name: 'fix-a', why: 'it is checked out here' }])
  })

  test('says what else keeps a branch that is checked out', async () => {
    await branch(sandbox, repo, 'unfinished')
    await gitIn(sandbox, repo.dir, 'switch', '-q', 'unfinished')

    const report = await list(sandbox, repo)

    // Switching away wouldn't make it one that can go, so that isn't the reason to give.
    expect(report.kept).toContainEqual({
      where: 'local',
      name: 'unfinished',
      why: 'its commits are in no merged pull request',
    })
  })

  test('reads as whoever gh is in the session, and changes nothing', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')

    await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    const requests = githubRequests(sandbox)
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every((request) => request.method === 'GET' && !request.asUser)).toBe(true)
    expect(await onOrigin(sandbox, repo)).toEqual(['dev', 'fix-a', 'main'])
  })

  test("stops when it can't read the pull requests", async () => {
    await branch(sandbox, repo, 'fix-a')

    const result = await cleanup(sandbox, repo, ['list'], {
      ...github(),
      [CLOSED]: { status: 502 },
    })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("couldn't read the pull requests")
    expect(result.stdout).toBe('')
  })
})

describe('worktrees', () => {
  async function worktree(name: string): Promise<string> {
    const path = join(sandbox.home, `wt-${name}`)
    await gitIn(sandbox, repo.dir, 'worktree', 'add', '-q', path, name)
    return path
  }

  test('lists a clean worktree whose branch can go', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const path = await worktree('fix-a')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    expect(report.worktrees).toEqual([
      { path, branch: 'fix-a', why: 'pull request #7 merged', ignored: [] },
    ])
    expect(report.local[0]?.worktree).toBe(path)
  })

  test('names the ignored files that would go with a worktree', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const path = await worktree('fix-a')
    writeFileSync(join(repo.dir, '.git', 'info', 'exclude'), '.env\nbuild/\n')
    writeFileSync(join(path, '.env'), 'KEY=value\n')
    mkdirSync(join(path, 'build'))
    writeFileSync(join(path, 'build', 'out.js'), '\n')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    // Git removes ignored files along with a worktree, and counts it as clean with them.
    expect(report.worktrees).toEqual([
      { path, branch: 'fix-a', why: 'pull request #7 merged', ignored: ['.env', 'build/'] },
    ])
  })

  test('keeps a worktree with uncommitted changes, and its branch', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const path = await worktree('fix-a')
    writeFileSync(join(path, 'notes.txt'), 'not committed\n')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    expect(report.worktrees).toEqual([])
    expect(report.local).toEqual([])
    expect(report.kept).toContainEqual({
      where: 'worktree',
      name: path,
      why: 'it has uncommitted changes',
    })
  })

  test('keeps a worktree whose state it cannot read', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const path = await worktree('fix-a')
    writeFileSync(join(repo.dir, '.git', 'worktrees', 'wt-fix-a', 'index'), 'not an index\n')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    // Git couldn't say whether it is clean, and that is not the same as clean.
    expect(report.worktrees).toEqual([])
    expect(report.local).toEqual([])
    expect(report.kept).toContainEqual({
      where: 'worktree',
      name: path,
      why: "its state couldn't be read",
    })
  })

  test('lists a worktree whose folder is gone', async () => {
    await branch(sandbox, repo, 'unfinished')
    const path = await worktree('unfinished')
    rmSync(path, { recursive: true })

    const report = await list(sandbox, repo)

    expect(report.worktrees).toEqual([
      { path, branch: 'unfinished', why: 'its folder is gone', ignored: [] },
    ])
  })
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

  async function worktree(name: string): Promise<string> {
    const path = join(sandbox.home, `wt-${name}`)
    await gitIn(sandbox, repo.dir, 'worktree', 'add', '-q', path, name)
    return path
  }

  test('lists its branch and worktree, and nothing of another that merged', async () => {
    const pulls = await twoMerged()
    const path = await worktree('fix-a')
    await worktree('fix-b')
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
    const path = await worktree('fix-a')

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
    const path = await worktree('fix-a')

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
    const path = await worktree('fix-a')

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
    const path = await worktree('fix-b')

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

describe('deleting', () => {
  test('deletes the branches it is given and no others', async () => {
    const a = await branch(sandbox, repo, 'fix-a')
    const b = await branch(sandbox, repo, 'fix-b')
    const pulls = [
      { number: 7, ref: 'fix-a', sha: a, state: 'merged' as const },
      { number: 8, ref: 'fix-b', sha: b, state: 'merged' as const },
    ]

    const result = await cleanup(
      sandbox,
      repo,
      ['delete', '--remote', 'fix-a', '--local', 'fix-a'],
      github(pulls),
    )

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Deleted `fix-a` on origin.')
    expect(result.stdout).toContain('Deleted the local branch `fix-a`.')
    expect(await onOrigin(sandbox, repo)).toEqual(['dev', 'fix-b', 'main'])
    expect(await inClone(sandbox, repo)).toEqual(['dev', 'fix-b'])
  })

  test('refuses a branch that is not on the list, and then deletes nothing', async () => {
    const a = await branch(sandbox, repo, 'fix-a')
    await branch(sandbox, repo, 'unfinished')

    const result = await cleanup(
      sandbox,
      repo,
      ['delete', '--remote', 'fix-a', '--remote', 'unfinished', '--remote', 'main'],
      github([{ number: 7, ref: 'fix-a', sha: a, state: 'merged' }]),
    )

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(
      '`unfinished` on origin stays: its commits are in no merged pull request',
    )
    expect(result.stderr).toContain('`main` on origin stays: it is never deleted')
    expect(result.stderr).toContain('Nothing was deleted')
    expect(await onOrigin(sandbox, repo)).toEqual(['dev', 'fix-a', 'main', 'unfinished'])
  })

  test('removes a worktree before the branch it holds', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const path = join(sandbox.home, 'wt-fix-a')
    await gitIn(sandbox, repo.dir, 'worktree', 'add', '-q', path, 'fix-a')
    const pulls = [{ number: 7, ref: 'fix-a', sha, state: 'merged' as const }]

    const alone = await cleanup(sandbox, repo, ['delete', '--local', 'fix-a'], github(pulls))
    const both = await cleanup(
      sandbox,
      repo,
      ['delete', '--local', 'fix-a', '--worktree', path],
      github(pulls),
    )

    expect(alone.code).toBe(1)
    expect(alone.stderr).toContain(`is checked out in the worktree at ${path}`)
    expect(both.code).toBe(0)
    expect(both.stdout).toContain(`Removed the worktree at ${path}.`)
    expect(await inClone(sandbox, repo)).toEqual(['dev'])
    expect(await gitIn(sandbox, repo.dir, 'worktree', 'list')).not.toContain(path)
  })

  test('asks for at least one name', async () => {
    const result = await cleanup(sandbox, repo, ['delete'], github())

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('name what to delete')
  })
})
