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
  mergeIntoDev,
  names,
  onOrigin,
  worktree,
} from './helpers/branches.ts'
import { githubRequests } from './helpers/github.ts'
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
  test('lists a clean worktree whose branch can go', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const path = await worktree(sandbox, repo, 'fix-a')

    const report = await list(sandbox, repo, [{ number: 7, ref: 'fix-a', sha, state: 'merged' }])

    expect(report.worktrees).toEqual([
      { path, branch: 'fix-a', why: 'pull request #7 merged', ignored: [] },
    ])
    expect(report.local[0]?.worktree).toBe(path)
  })

  test('names the ignored files that would go with a worktree', async () => {
    const sha = await branch(sandbox, repo, 'fix-a')
    const path = await worktree(sandbox, repo, 'fix-a')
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
    const path = await worktree(sandbox, repo, 'fix-a')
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
    const path = await worktree(sandbox, repo, 'fix-a')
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
    const path = await worktree(sandbox, repo, 'unfinished')
    rmSync(path, { recursive: true })

    const report = await list(sandbox, repo)

    expect(report.worktrees).toEqual([
      { path, branch: 'unfinished', why: 'its folder is gone', ignored: [] },
    ])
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
