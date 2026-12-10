import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { githubRequests, REPO, type Routes, stubGitHub } from './helpers/github.ts'
import { MAINTAINER_SCRIPTS, MAINTAINER_TOOLS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const RELEASE_CHECK = join(MAINTAINER_SCRIPTS, 'release-check')
const PLACEHOLDER = '<!-- release-notes:todo -->'

interface Finding {
  id: string
  ok: boolean | null
  summary: string
  fix: string | null
}

interface Report {
  repo: string
  version: string
  tag: string
  workflow: string
  findings: Finding[]
}

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

function at(path: string): string {
  return path === '' ? `GET repos/${REPO}` : `GET repos/${REPO}/${path}`
}

/** The baseline's release workflow with the repository's own commands filled in. */
function releaseWorkflow(versionCommand = 'jq -r .version package.json', extra = ''): string {
  return (
    readFileSync(join(MAINTAINER_TOOLS, 'baseline', 'workflows', 'release.yml'), 'utf8').replace(
      'VERSION_COMMAND',
      versionCommand,
    ) + extra
  )
}

function release(tag: string, fields: Record<string, unknown> = {}) {
  return { tag_name: tag, name: tag, draft: false, body: '## Added\n\n- A thing.', ...fields }
}

/** A repository whose version 1.3.0 on main is tagged, published and merged back. */
function released(): Routes {
  return {
    [at('')]: { body: { full_name: REPO, default_branch: 'dev' } },
    [at('contents/.github/workflows/release.yml?ref=main')]: { text: releaseWorkflow() },
    [at('contents/package.json?ref=main')]: {
      text: JSON.stringify({ name: 'widgets', version: '1.3.0' }),
    },
    [at('git/matching-refs/tags/v')]: {
      body: [
        { ref: 'refs/tags/v1' },
        { ref: 'refs/tags/v1.2.0' },
        { ref: 'refs/tags/v1.3.0' },
        { ref: 'refs/tags/v1.10.0-rc.1' },
      ],
    },
    [at('releases?per_page=100')]: { body: [release('v1.3.0'), release('v1.2.0')] },
    [at('compare/v1.3.0...main')]: { body: { ahead_by: 0, behind_by: 0 } },
    [at('compare/dev...main')]: { body: { ahead_by: 2, behind_by: 0, files: [] } },
  }
}

async function check(routes: Routes, args: string[] = []) {
  stubGitHub(sandbox, routes)
  const result = await sandbox.run([RELEASE_CHECK, REPO, ...args])
  const report: Report | null = result.code === 0 ? JSON.parse(result.stdout) : null
  return { result, report }
}

function finding(report: Report | null, id: string): Finding {
  const found = report?.findings.find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`no finding ${id}`)
  return found
}

function notOk(report: Report | null): string[] {
  return (report?.findings ?? []).filter((entry) => entry.ok === false).map((entry) => entry.id)
}

describe('a release that went through', () => {
  test('has nothing to fix', async () => {
    const { result, report } = await check(released())

    expect(result.stderr).toBe('')
    expect(report?.repo).toBe(REPO)
    expect(report?.version).toBe('1.3.0')
    expect(report?.tag).toBe('v1.3.0')
    expect(notOk(report)).toEqual([])
    expect(report?.findings.map((entry) => entry.id)).toEqual([
      'version-tagged',
      'release-published',
      'notes-written',
      'release-covers-main',
      'no-stray-drafts',
      'registry-version',
      'dev-has-main',
    ])
    expect(report?.findings.every((entry) => entry.ok !== true || entry.fix === null)).toBe(true)
  })

  test('only reads, and reads as the user', async () => {
    await check(released())

    const requests = githubRequests(sandbox)
    expect(requests.length).toBeGreaterThan(4)
    expect(requests.every((request) => request.method === 'GET')).toBe(true)
    expect(requests.every((request) => request.asUser && !request.hadToken)).toBe(true)
  })

  test('leaves the registry alone when the release workflow publishes to none', async () => {
    const { report } = await check(released())

    expect(finding(report, 'registry-version').ok).toBeNull()
    expect(sandbox.calls('curl')).toEqual([])
  })
})

describe('a release that did not go through', () => {
  test('flags a version on main that has no tag', async () => {
    const routes = released()
    routes[at('contents/package.json?ref=main')] = {
      text: JSON.stringify({ name: 'widgets', version: '1.4.0' }),
    }

    const { report } = await check(routes)

    expect(report?.version).toBe('1.4.0')
    expect(notOk(report)).toEqual(['version-tagged', 'release-published'])
    expect(finding(report, 'version-tagged').summary).toContain('v1.4.0')
    expect(finding(report, 'version-tagged').fix).toContain('gh run list')
    expect(finding(report, 'release-covers-main').ok).toBeNull()
    expect(finding(report, 'notes-written').ok).toBeNull()
  })

  test('flags a release that is still a draft, once', async () => {
    const routes = released()
    routes[at('releases?per_page=100')] = {
      body: [release('v1.3.0', { draft: true }), release('v1.2.0')],
    }

    const { report } = await check(routes)

    expect(notOk(report)).toEqual(['release-published'])
    expect(finding(report, 'release-published').fix).toContain(
      'gh release edit v1.3.0 --draft=false',
    )
  })

  test('flags drafts that belong to no release', async () => {
    const routes = released()
    routes[at('releases?per_page=100')] = {
      body: [
        release('v1.3.0'),
        release('v1.3.1', { draft: true, name: 'Next' }),
        release('', { draft: true, name: 'Untitled' }),
      ],
    }

    const { report } = await check(routes)

    expect(notOk(report)).toEqual(['no-stray-drafts'])
    expect(finding(report, 'no-stray-drafts').summary).toContain('Next')
    expect(finding(report, 'no-stray-drafts').summary).toContain('Untitled')
  })

  test('flags notes nobody wrote', async () => {
    const bodies = [
      `${PLACEHOLDER}\n## Release notes\n\n_Replace everything here._`,
      '## Release notes\n\n_Replace this paragraph with notes for this release._',
      '',
      null,
    ]
    for (const body of bodies) {
      const routes = released()
      routes[at('releases?per_page=100')] = { body: [release('v1.3.0', { body })] }

      const { report } = await check(routes)

      expect(notOk(report)).toEqual(['notes-written'])
    }
  })

  test('flags commits on main that no release covers', async () => {
    const routes = released()
    routes[at('compare/v1.3.0...main')] = { body: { ahead_by: 2, behind_by: 0 } }

    const { report } = await check(routes)

    expect(notOk(report)).toEqual(['release-covers-main'])
    expect(finding(report, 'release-covers-main').summary).toContain('2 commits')
  })

  test('flags changes on main that dev does not have', async () => {
    const routes = released()
    routes[at('compare/dev...main')] = {
      body: { ahead_by: 3, files: [{ filename: 'src/fix.ts' }, { filename: 'package.json' }] },
    }

    const { report } = await check(routes)

    expect(notOk(report)).toEqual(['dev-has-main'])
    expect(finding(report, 'dev-has-main').summary).toContain('src/fix.ts')
    expect(finding(report, 'dev-has-main').fix).toContain('main')
  })
})

describe('what it can and cannot tell', () => {
  test('does not look for a working branch where main is the default branch', async () => {
    const routes = released()
    routes[at('')] = { body: { full_name: REPO, default_branch: 'main' } }

    const { report } = await check(routes)

    expect(finding(report, 'dev-has-main').ok).toBeNull()
    expect(notOk(report)).toEqual([])
  })

  test('checks the highest release tag when it cannot run the version command', async () => {
    const routes = released()
    routes[at('contents/.github/workflows/release.yml?ref=main')] = {
      text: releaseWorkflow("cargo pkgid | cut -d'#' -f2"),
    }

    const { report } = await check(routes)

    expect(report?.version).toBe('1.3.0')
    expect(finding(report, 'version-tagged').ok).toBeNull()
    expect(notOk(report)).toEqual([])
    expect(githubRequests(sandbox).map((request) => request.path)).not.toContain(
      `repos/${REPO}/contents/package.json?ref=main`,
    )
  })

  test('checks the release it is given', async () => {
    const routes = released()
    routes[at('compare/v1.2.0...main')] = { body: { ahead_by: 9, behind_by: 0 } }

    const { report } = await check(routes, ['--version', '1.2.0'])

    expect(report?.tag).toBe('v1.2.0')
    expect(finding(report, 'release-published').ok).toBe(true)
    expect(finding(report, 'release-covers-main').ok).toBe(false)
  })

  test('fails with a reason when there is no release to check', async () => {
    const routes = released()
    delete routes[at('contents/.github/workflows/release.yml?ref=main')]
    routes[at('git/matching-refs/tags/v')] = { body: [] }

    const { result } = await check(routes)

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('release-check:')
  })

  test('fails with a reason when the repository cannot be read', async () => {
    const { result } = await check({})

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`couldn't read ${REPO}`)
  })

  test('refuses a version that is not X.Y.Z', async () => {
    const { result } = await check(released(), ['--version', 'v1.2'])

    expect(result.code).toBe(1)
    expect(githubRequests(sandbox)).toEqual([])
  })
})

describe('the workflow that publishes the release', () => {
  const RELEASE = at('contents/.github/workflows/release.yml?ref=main')
  const LISTING = at('contents/.github/workflows?ref=main')
  /** A `release.yml` that belongs to another tool: it builds when a tag is pushed. */
  const ANOTHER_TOOLS =
    'name: Release\non:\n  push:\n    tags: ["v*"]\njobs:\n  build:\n    steps:\n      - run: dist build\n'

  /** `main` is at 1.4.0, which has no tag, and another tool owns `release.yml`. */
  function untagged(workflows: string[]): Routes {
    const routes = released()
    routes[at('contents/package.json?ref=main')] = {
      text: JSON.stringify({ name: 'widgets', version: '1.4.0' }),
    }
    routes[RELEASE] = { text: ANOTHER_TOOLS }
    routes[LISTING] = { body: workflows.map((name) => ({ name, type: 'file' })) }
    return routes
  }

  test('is release.yml where that file calls the shared action', async () => {
    const { report } = await check(released())

    expect(report?.workflow).toBe('release.yml')
    expect(githubRequests(sandbox).map((request) => request.path)).not.toContain(
      `repos/${REPO}/contents/.github/workflows?ref=main`,
    )
  })

  test('is the one that calls the shared action, where another tool owns release.yml', async () => {
    const routes = untagged(['release.yml', 'tag-release.yml'])
    routes[at('contents/.github/workflows/tag-release.yml?ref=main')] = { text: releaseWorkflow() }

    const { report } = await check(routes)

    expect(report?.workflow).toBe('tag-release.yml')
    expect(report?.version).toBe('1.4.0')
    expect(finding(report, 'version-tagged').ok).toBe(false)
    expect(finding(report, 'version-tagged').fix).toContain('--workflow tag-release.yml')
  })

  test('is taken to be release.yml where no workflow calls the shared action', async () => {
    const { report } = await check(untagged(['release.yml']))

    expect(report?.workflow).toBe('release.yml')
    expect(report?.version).toBe('1.3.0')
    expect(finding(report, 'version-tagged').ok).toBeNull()
  })

  test('is taken to be release.yml where the workflows cannot be read', async () => {
    const routes = untagged([])
    routes[LISTING] = { status: 502 }

    const { result, report } = await check(routes)

    expect(result.stderr).toBe('')
    expect(report?.workflow).toBe('release.yml')
    expect(report?.version).toBe('1.3.0')
  })
})

describe('a release that is published to a registry', () => {
  function publishing(registryAnswer: string): Routes {
    const routes = released()
    routes[at('contents/.github/workflows/release.yml?ref=main')] = {
      text: releaseWorkflow(
        'jq -r .version package.json',
        "      - if: steps.release.outputs.is-new == 'true'\n        run: npm publish\n",
      ),
    }
    routes[at('contents/package.json?ref=main')] = {
      text: JSON.stringify({ name: '@acme/widgets', version: '1.3.0' }),
    }
    sandbox.stub('curl', registryAnswer)
    return routes
  }

  test('passes when the registry has the released version', async () => {
    const { report } = await check(publishing(`echo '{"latest":"1.3.0"}'`))

    expect(finding(report, 'registry-version').ok).toBe(true)
    const url = sandbox.calls('curl')[0]?.at(-1)
    expect(url).toBe('https://registry.npmjs.org/-/package/@acme%2fwidgets/dist-tags')
  })

  test('flags a registry that is behind the release', async () => {
    const { report } = await check(publishing(`echo '{"latest":"1.2.0"}'`))

    expect(notOk(report)).toEqual(['registry-version'])
    expect(finding(report, 'registry-version').summary).toContain('1.2.0')
    expect(finding(report, 'registry-version').summary).toContain('1.3.0')
  })

  test('leaves the finding open when the registry cannot be reached', async () => {
    const { report } = await check(publishing('exit 22'))

    expect(finding(report, 'registry-version').ok).toBeNull()
    expect(notOk(report)).toEqual([])
  })
})
