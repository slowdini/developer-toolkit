import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ACTIONS,
  BUMP_COMMAND,
  type GhState,
  ghCalls,
  gitIn,
  openedPrBody,
  option,
  publishedNotes,
  type ReleaseRepo,
  releaseRepo,
  stubReleaseGh,
  VERSION_COMMAND,
} from './helpers/release.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const GUARD = join(ACTIONS, 'release-guard', 'guard.sh')
const OPEN = join(ACTIONS, 'open-release-pr', 'open.sh')
const PUBLISH = join(ACTIONS, 'publish-release', 'publish.sh')
const LIB = join(ACTIONS, 'lib', 'release.sh')
const PLACEHOLDER = '<!-- release-notes:todo -->'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('comparing versions', () => {
  async function greater(a: string, b: string): Promise<boolean> {
    const result = await sandbox.run(['bash', '-c', `. '${LIB}'; version_gt "$1" "$2"`, '-', a, b])
    return result.code === 0
  }

  test('compares each part as a number', async () => {
    expect(await greater('1.10.0', '1.9.0')).toBe(true)
    expect(await greater('2.0.0', '1.99.99')).toBe(true)
    expect(await greater('1.2.10', '1.2.9')).toBe(true)
    expect(await greater('1.9.0', '1.10.0')).toBe(false)
    expect(await greater('1.2.3', '1.2.3')).toBe(false)
    expect(await greater('0.9.9', '1.0.0')).toBe(false)
  })
})

describe('release-guard', () => {
  async function guard(
    repo: ReleaseRepo,
    env: Record<string, string> = {},
    versionCommand = VERSION_COMMAND,
  ) {
    return sandbox.run([GUARD], {
      cwd: repo.dir,
      env: {
        HEAD_REF: 'dev',
        HEAD_REPO: 'acme/widgets',
        GITHUB_REPOSITORY: 'acme/widgets',
        VERSION_COMMAND: versionCommand,
        ...env,
      },
    })
  }

  test('passes a version above the latest release', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.10.0', tags: ['v1.2.0', 'v1.9.0'] })

    const result = await guard(repo)

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('1.10.0')
    expect(result.stdout).toContain('v1.9.0')
  })

  test('passes the first release, when there is no tag yet', async () => {
    const repo = await releaseRepo(sandbox, { version: '0.1.0' })

    const result = await guard(repo)

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('first release')
  })

  test('fails a version that is not above the latest release', async () => {
    for (const version of ['1.9.0', '1.8.5']) {
      const repo = await releaseRepo(sandbox, { version, tags: ['v1.9.0'] })

      const result = await guard(repo)

      expect(result.code).toBe(1)
      expect(result.stdout).toContain('::error::')
      expect(result.stdout).toContain('v1.9.0')
      sandbox.cleanup()
      sandbox = createSandbox()
    }
  })

  test('counts only tags that are a release version', async () => {
    const repo = await releaseRepo(sandbox, {
      version: '0.2.0',
      tags: ['v0', 'v0.1.0', 'v3.0.0-rc.1', 'vnext'],
    })

    const result = await guard(repo)

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('v0.1.0')
  })

  test('fails a pull request from a branch that releases do not come from', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.3.0', tags: ['v1.2.0'] })

    const feature = await guard(repo, { HEAD_REF: 'feature/login' })
    const hotfix = await guard(repo, { HEAD_REF: 'hotfix/login' })

    expect(feature.code).toBe(1)
    expect(feature.stdout).toContain('::error::')
    expect(feature.stdout).toContain('feature/login')
    expect(hotfix.code).toBe(0)
  })

  test('fails a pull request from a fork, also when its branch has the name of one releases come from', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.3.0', tags: ['v1.2.0'] })

    // GitHub gives no repository for a fork that was deleted.
    for (const HEAD_REPO of ['someone/widgets', '']) {
      const result = await guard(repo, { HEAD_REPO })

      expect(result.code).toBe(1)
      expect(result.stdout).toContain('::error::')
      expect(result.stdout).toContain('acme/widgets')
    }
  })

  test('is given the repository a pull request comes from', () => {
    const action = readFileSync(join(ACTIONS, 'release-guard', 'action.yml'), 'utf8')

    expect(action).toMatch(/HEAD_REPO: .*github\.event\.pull_request\.head\.repo\.full_name/)
  })

  test('takes the branches releases come from as an input', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.3.0', tags: ['v1.2.0'] })
    const env = { ALLOWED_HEADS: 'develop release/*' }

    expect((await guard(repo, { ...env, HEAD_REF: 'release/1.3' })).code).toBe(0)
    expect((await guard(repo, { ...env, HEAD_REF: 'dev' })).code).toBe(1)
  })

  test('fails a version that is not X.Y.Z, or a command that gives none', async () => {
    const malformed = await releaseRepo(sandbox, { version: '1.3' })

    const result = await guard(malformed)
    const broken = await guard(malformed, {}, 'cat no-such-file')

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('X.Y.Z')
    expect(broken.code).toBe(1)
    expect(broken.stdout).toContain('::error::')
  })
})

describe('open-release-pr', () => {
  async function open(repo: ReleaseRepo, version: string, env: Record<string, string> = {}) {
    return sandbox.run([OPEN], {
      cwd: repo.dir,
      env: {
        VERSION: version,
        VERSION_COMMAND,
        BUMP_COMMAND,
        GH_TOKEN: 'release-token',
        RUNNER_TEMP: join(sandbox.root, 'tmp'),
        ...env,
      },
    })
  }

  function versionOnOrigin(repo: ReleaseRepo): Promise<string> {
    return gitIn(sandbox, repo.origin, 'show', 'dev:package.json').then(
      (text) => JSON.parse(text).version,
    )
  }

  test('raises the version on dev and opens the pull request into main', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.2.0', tags: ['v1.2.0'] })
    stubReleaseGh(sandbox)

    const result = await open(repo, '1.3.0')

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(await versionOnOrigin(repo)).toBe('1.3.0')
    expect(await gitIn(sandbox, repo.origin, 'log', '-1', '--format=%s|%an', 'dev')).toBe(
      'Bump the version to 1.3.0|github-actions[bot]',
    )
    expect(await gitIn(sandbox, repo.origin, 'rev-list', '--count', 'main..dev')).toBe('1')
    const create = ghCalls(sandbox, 'pr create')[0]
    expect(option(create, '--base')).toBe('main')
    expect(option(create, '--head')).toBe('dev')
    expect(option(create, '--title')).toBe('Release v1.3.0')
    expect(openedPrBody(sandbox)).toContain(PLACEHOLDER)
    expect(result.stdout).toContain('https://github.com/acme/widgets/pull/7')
  })

  test("commits with the caller's message, with the version in place of {version}", async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)

    const result = await open(repo, '1.3.0', {
      COMMIT_MESSAGE: 'chore: bump the version to {version} ({version})',
    })

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(await gitIn(sandbox, repo.origin, 'log', '-1', '--format=%s|%an', 'dev')).toBe(
      'chore: bump the version to 1.3.0 (1.3.0)|github-actions[bot]',
    )
  })

  test('keeps its own commit message when the caller gives an empty one', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)

    // An input set from a variable that doesn't exist arrives as an empty string.
    const result = await open(repo, '1.3.0', { COMMIT_MESSAGE: '' })

    expect(result.code).toBe(0)
    expect(await gitIn(sandbox, repo.origin, 'log', '-1', '--format=%s', 'dev')).toBe(
      'Bump the version to 1.3.0',
    )
  })

  test('the action hands the commit message to the script', () => {
    const action = readFileSync(join(ACTIONS, 'open-release-pr', 'action.yml'), 'utf8')

    expect(action).toMatch(/^ {2}commit-message:$/m)
    expect(action).toMatch(/COMMIT_MESSAGE: \$\{\{ inputs\.commit-message \}\}/)
  })

  test('refuses a version that is not X.Y.Z before it does anything', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)

    for (const version of ['v1.3.0', '1.3', '1.3.0-rc.1', '']) {
      const result = await open(repo, version)

      expect(result.code).toBe(1)
      expect(result.stdout).toContain('::error::')
    }
    expect(sandbox.calls('gh')).toEqual([])
    expect(await versionOnOrigin(repo)).toBe('1.2.0')
  })

  test('refuses while a release pull request is open', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox, { openReleasePr: 'https://github.com/acme/widgets/pull/5' })

    const result = await open(repo, '1.3.0')

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('https://github.com/acme/widgets/pull/5')
    expect(await versionOnOrigin(repo)).toBe('1.2.0')
    expect(ghCalls(sandbox, 'pr create')).toEqual([])
  })

  test('refuses a version that is not above the current one and the latest release', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.2.0', tags: ['v1.2.0', 'v1.4.0'] })
    stubReleaseGh(sandbox)

    for (const version of ['1.2.0', '1.1.9', '1.4.0', '1.3.0']) {
      const result = await open(repo, version)

      expect(result.code).toBe(1)
      expect(result.stdout).toContain('::error::')
    }
    expect(await versionOnOrigin(repo)).toBe('1.2.0')
    expect(ghCalls(sandbox, 'pr create')).toEqual([])
  })

  test('refuses when the bump command leaves the version as it was', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)

    const result = await open(repo, '1.3.0', { BUMP_COMMAND: 'true' })

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('::error::')
    expect(result.stdout).toContain('1.2.0')
    expect(await versionOnOrigin(repo)).toBe('1.2.0')
    expect(ghCalls(sandbox, 'pr create')).toEqual([])
  })

  test('stops at the first line of the bump command that fails', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)

    // The version is written, the next line fails and the last line passes.
    const result = await open(repo, '1.3.0', {
      BUMP_COMMAND: `${BUMP_COMMAND}\nfalse\ntouch ran-after-the-failure`,
    })

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('::error::The bump command failed')
    expect(existsSync(join(repo.dir, 'ran-after-the-failure'))).toBe(false)
    expect(await versionOnOrigin(repo)).toBe('1.2.0')
    expect(ghCalls(sandbox, 'pr create')).toEqual([])
  })

  test("opens the pull request with the caller's body under the marker", async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)
    writeFileSync(join(repo.dir, 'release-body.md'), '## Release notes\n\n### Highlights\n')

    const result = await open(repo, '1.3.0', { BODY_FILE: 'release-body.md' })

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(openedPrBody(sandbox)).toBe(`${PLACEHOLDER}\n## Release notes\n\n### Highlights\n`)
  })

  test('leaves a body file that already has the marker as it is', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)
    const body = `## Release notes\n\n${PLACEHOLDER}\n\n### Highlights\n`
    writeFileSync(join(repo.dir, 'release-body.md'), body)

    const result = await open(repo, '1.3.0', { BODY_FILE: 'release-body.md' })

    expect(result.code).toBe(0)
    expect(openedPrBody(sandbox)).toBe(body)
  })

  test('refuses a body file that is not there before it pushes anything', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)

    const result = await open(repo, '1.3.0', { BODY_FILE: 'release-body.md' })

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('::error::')
    expect(result.stdout).toContain('release-body.md')
    expect(await versionOnOrigin(repo)).toBe('1.2.0')
    expect(ghCalls(sandbox, 'pr create')).toEqual([])
  })

  test('uses the token it is given for every gh call', async () => {
    const repo = await releaseRepo(sandbox)
    stubReleaseGh(sandbox)

    await open(repo, '1.3.0')

    const tokens = readFileSync(join(sandbox.root, 'release-gh', 'tokens'), 'utf8').trim()
    expect(new Set(tokens.split('\n'))).toEqual(new Set(['release-token']))
  })
})

describe('publish-release', () => {
  const SHA = 'a'.repeat(40)

  /** Runs publish-release, with gh stubbed from `state`, or as the test stubbed it for null. */
  async function publish(
    repo: ReleaseRepo,
    state: GhState | null,
    env: Record<string, string> = {},
  ) {
    if (state) stubReleaseGh(sandbox, state)
    const output = join(sandbox.root, 'github-output')
    const result = await sandbox.run([PUBLISH], {
      cwd: repo.dir,
      env: {
        VERSION_COMMAND,
        GH_TOKEN: 'workflow-token',
        GITHUB_REPOSITORY: 'acme/widgets',
        GITHUB_SHA: SHA,
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: join(sandbox.root, 'tmp'),
        ...env,
      },
    })
    const outputs = Object.fromEntries(
      (existsSync(output) ? readFileSync(output, 'utf8') : '')
        .split('\n')
        .filter((line) => line.includes('='))
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    )
    return { result, outputs }
  }

  function merged(body: string | null, sha = SHA): GhState {
    return { pulls: [{ number: 7, body, merge_commit_sha: sha }] }
  }

  /** The paths publish-release asked GitHub to compare, oldest first. */
  function compareCalls(): string[] {
    return sandbox
      .calls('gh')
      .map((call) => call[1] ?? '')
      .filter((path) => path.includes('/compare/'))
  }

  test("publishes the release with the merged pull request's body as its notes", async () => {
    const repo = await releaseRepo(sandbox, { version: '1.3.0', tags: ['v1.2.0'] })

    const { result, outputs } = await publish(repo, merged('## Added\n\n- A thing.'))

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    const create = ghCalls(sandbox, 'release create')[0]
    expect(create?.[2]).toBe('v1.3.0')
    expect(option(create, '--target')).toBe(SHA)
    expect(option(create, '--title')).toBe('v1.3.0')
    expect(publishedNotes(sandbox)).toBe('## Added\n\n- A thing.\n')
    expect(outputs).toEqual({ tag: 'v1.3.0', version: '1.3.0', 'is-new': 'true' })
  })

  test("uses GitHub's generated notes when the body was left as the placeholder, or is empty", async () => {
    const bodies = [
      `${PLACEHOLDER}\n## Release notes\n\n_Replace this line._`,
      '## Release notes\n\n_Replace this paragraph with notes for this release._',
      '',
      null,
    ]
    for (const body of bodies) {
      const repo = await releaseRepo(sandbox, { version: '1.3.0', tags: ['v1.1.0', 'v1.2.0'] })

      const { result } = await publish(repo, merged(body))

      expect(result.code).toBe(0)
      expect(publishedNotes(sandbox)).toBe('Generated notes.\n')
      const generate = sandbox.calls('gh').find((call) => call[1]?.endsWith('generate-notes'))
      expect(generate).toContain('tag_name=v1.3.0')
      expect(generate).toContain('previous_tag_name=v1.2.0')
      sandbox.cleanup()
      sandbox = createSandbox()
    }
  })

  test('takes the notes from the pull request that this commit merged', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.3.0' })

    await publish(repo, {
      pulls: [
        { number: 3, body: 'An earlier pull request.', merge_commit_sha: 'b'.repeat(40) },
        { number: 7, body: 'The release notes.', merge_commit_sha: SHA },
      ],
    })

    expect(publishedNotes(sandbox)).toBe('The release notes.\n')
  })

  test('does nothing when the version is already released at an earlier commit', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.2.0', tags: ['v1.2.0'] })
    const tagged = await gitIn(sandbox, repo.dir, 'rev-parse', 'HEAD')

    const { result, outputs } = await publish(repo, {
      ...merged('Notes.'),
      releases: ['v1.2.0'],
      compare: 'ahead',
    })

    expect(result.stdout).not.toContain('::error::')
    expect(result.code).toBe(0)
    expect(ghCalls(sandbox, 'release create')).toEqual([])
    expect(compareCalls()).toEqual([`repos/acme/widgets/compare/${tagged}...${SHA}`])
    expect(outputs).toEqual({ tag: 'v1.2.0', version: '1.2.0', 'is-new': 'false' })
  })

  test('does nothing when the version is already released at this commit', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.2.0', tags: ['v1.2.0'] })
    const head = await gitIn(sandbox, repo.dir, 'rev-parse', 'HEAD')

    const { result, outputs } = await publish(
      repo,
      { ...merged('Notes.', head), releases: ['v1.2.0'], compare: 'diverged' },
      { GITHUB_SHA: head },
    )

    expect(result.code).toBe(0)
    expect(compareCalls()).toEqual([])
    expect(outputs['is-new']).toBe('false')
  })

  // Anyone who can push can make a tag. One made before the release merges would stand
  // in for the release, at whatever commit it was put on.
  test('fails when the tag points at a commit that is not this one or one before it', async () => {
    for (const compare of ['behind', 'diverged'] as const) {
      const repo = await releaseRepo(sandbox, { version: '1.2.0', tags: ['v1.2.0'] })

      const { result, outputs } = await publish(repo, {
        ...merged('Notes.'),
        releases: ['v1.2.0'],
        compare,
      })

      expect(result.code).toBe(1)
      expect(result.stdout).toContain('::error::v1.2.0 points at')
      expect(ghCalls(sandbox, 'release create')).toEqual([])
      expect(outputs['is-new']).toBeUndefined()
      sandbox.cleanup()
      sandbox = createSandbox()
    }
  })

  test('fails when the tag has no release', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.2.0', tags: ['v1.2.0'] })

    const { result, outputs } = await publish(repo, {
      ...merged('Notes.'),
      releases: [],
      compare: 'ahead',
    })

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('::error::v1.2.0 is tagged')
    expect(result.stdout).toContain('has no release')
    expect(ghCalls(sandbox, 'release create')).toEqual([])
    expect(outputs['is-new']).toBeUndefined()
  })

  test('compares the commit an annotated tag points at, not the tag', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.2.0' })
    const head = await gitIn(sandbox, repo.dir, 'rev-parse', 'HEAD')
    await gitIn(sandbox, repo.dir, 'tag', '-a', '-m', 'Release 1.2.0', 'v1.2.0')
    await gitIn(sandbox, repo.dir, 'push', '-q', 'origin', 'v1.2.0')
    await gitIn(sandbox, repo.dir, 'tag', '-d', 'v1.2.0')

    const { result } = await publish(repo, {
      ...merged('Notes.'),
      releases: ['v1.2.0'],
      compare: 'ahead',
    })

    expect(result.code).toBe(0)
    expect(compareCalls()).toEqual([`repos/acme/widgets/compare/${head}...${SHA}`])
  })

  test('fails when it cannot tell whether the tag has a release', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.2.0', tags: ['v1.2.0'] })
    // A release lookup that fails for another reason than a missing release.
    sandbox.stub(
      'gh',
      `case "$*" in
  *'/releases/tags/'*) echo 'gh: Server Error (HTTP 502)' >&2; exit 1 ;;
  *'/compare/'*) echo ahead ;;
  *) exit 97 ;;
esac`,
    )

    const { result } = await publish(repo, null)

    expect(result.code).toBe(1)
    expect(result.stdout).toContain("::error::Couldn't read the release of v1.2.0")
  })

  test('puts the tag into the title it is given', async () => {
    const repo = await releaseRepo(sandbox, { version: '1.3.0' })

    await publish(repo, merged('Notes.'), { TITLE: 'widgets {tag}' })

    expect(option(ghCalls(sandbox, 'release create')[0], '--title')).toBe('widgets v1.3.0')
  })

  test('fails a version that is not X.Y.Z', async () => {
    const repo = await releaseRepo(sandbox, { version: 'next' })

    const { result } = await publish(repo, merged('Notes.'))

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('::error::')
    expect(ghCalls(sandbox, 'release create')).toEqual([])
  })
})
