import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { initRepo } from './helpers/bot.ts'
import { at, githubRequests, REPO, type Routes, stubGitHub } from './helpers/github.ts'
import { MAINTAINER_SCRIPTS, MAINTAINER_TOOLS } from './helpers/plugins.ts'
import { createSandbox, type RunResult, type Sandbox } from './helpers/sandbox.ts'

const TOOLKIT = 'slowdini/developer-toolkit'
const LATEST = `GET repos/${TOOLKIT}/releases/latest`
const RECORD = at('contents/.github/developer-toolkit.json?ref=dev')
// The record's name before 0.4.0, when the toolkit was solo-developer-toolkit.
const FORMER_RECORD = at('contents/.github/solo-developer-toolkit.json?ref=dev')
const OPEN_PR = at('pulls?state=open&head=acme:toolkit-upgrade&per_page=1')

interface Step {
  id: string
  title: string
  optional: boolean
  file: string
}

interface Finding {
  id: string
  ok: boolean | null
  summary: string
  fix: string | null
}

interface Report {
  repo: string
  installed: string
  latest: string | null
  recorded: boolean | null
  open_pr: { number: number; url: string } | null
  steps: Step[]
  findings: Finding[]
}

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

function stepFile(title: string, optional: boolean): string {
  return `---
title: ${title}
optional: ${optional}
---

## Applies to

Every repository.

## Check

Look.

## Do

Change it.
`
}

const STEPS = {
  '0001-first.md': stepFile('The first step', false),
  '0002-second.md': stepFile('The second step: an option', true),
}

/** The steps the plugin ships, as `installPlugin` takes them. */
function shippedSteps(): Record<string, string> {
  const folder = join(MAINTAINER_TOOLS, 'upgrades')
  return Object.fromEntries(
    readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  )
}

/**
 * A copy of the plugin's scripts in a plugin folder of its own, at `version` and with
 * `steps` as its upgrade steps. Returns the folder.
 */
function installPlugin(
  options: {
    version?: string
    steps?: Record<string, string> | null
    manifests?: Array<'.claude-plugin' | '.antigravity-plugin'>
  } = {},
): string {
  const plugin = join(sandbox.root, 'plugin')
  cpSync(MAINTAINER_SCRIPTS, join(plugin, 'scripts'), { recursive: true })
  for (const dir of options.manifests ?? ['.claude-plugin']) {
    mkdirSync(join(plugin, dir), { recursive: true })
    writeFileSync(
      join(plugin, dir, 'plugin.json'),
      JSON.stringify({
        name: 'dtk-maintainer-tools',
        version: options.version ?? '1.4.0',
        repository: `https://github.com/${TOOLKIT}`,
      }),
    )
  }
  const steps = options.steps === undefined ? STEPS : options.steps
  if (steps !== null) {
    mkdirSync(join(plugin, 'upgrades'), { recursive: true })
    for (const [name, text] of Object.entries(steps)) {
      writeFileSync(join(plugin, 'upgrades', name), text)
    }
  }
  return plugin
}

/** A repository on `dev` with no record and no upgrade pull request, and the toolkit at 1.4.0. */
function repository(changes: Routes = {}): Routes {
  return {
    [at('')]: { body: { full_name: REPO, default_branch: 'dev' } },
    [LATEST]: { body: { tag_name: 'v1.4.0' } },
    [OPEN_PR]: { body: [] },
    ...changes,
  }
}

function record(...ids: string[]): Routes {
  return { [RECORD]: { text: JSON.stringify({ upgrades_reviewed: ids }) } }
}

function run(
  routes: Routes,
  options: { plugin?: string; args?: string[]; cwd?: string; env?: Record<string, string> } = {},
): Promise<RunResult> {
  stubGitHub(sandbox, routes)
  const plugin = options.plugin ?? installPlugin()
  return sandbox.run([join(plugin, 'scripts', 'upgrade-check'), ...(options.args ?? [REPO])], {
    cwd: options.cwd,
    env: { GH_TOKEN: 'ghs_the-bots-token', ...options.env },
  })
}

async function check(
  routes: Routes,
  options: { plugin?: string; args?: string[]; cwd?: string; env?: Record<string, string> } = {},
): Promise<Report> {
  const result = await run(routes, options)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout)
}

function finding(report: Report, id: string): Finding {
  const found = report.findings.find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`no finding ${id}`)
  return found
}

describe('the steps a repository has yet to review', () => {
  test('are all of them where the repository has no record', async () => {
    const plugin = installPlugin()

    const report = await check(repository(), { plugin })

    expect(report.repo).toBe(REPO)
    expect(report.recorded).toBe(false)
    expect(report.steps).toEqual([
      {
        id: '0001-first',
        title: 'The first step',
        optional: false,
        file: join(plugin, 'upgrades', '0001-first.md'),
      },
      {
        id: '0002-second',
        title: 'The second step: an option',
        optional: true,
        file: join(plugin, 'upgrades', '0002-second.md'),
      },
    ])
    const steps = finding(report, 'upgrade-steps')
    expect(steps.ok).toBe(false)
    expect(steps.summary).toContain('2 upgrade steps')
    expect(steps.summary).toContain('no record')
    expect(steps.fix).toBe('file')
  })

  test('leave out the ones its record names', async () => {
    const report = await check(repository(record('0001-first')))

    expect(report.recorded).toBe(true)
    expect(report.steps.map((step) => step.id)).toEqual(['0002-second'])
    const steps = finding(report, 'upgrade-steps')
    expect(steps.ok).toBe(false)
    expect(steps.summary).toContain('1 upgrade step ')
    expect(steps.summary).toContain('`0002-second`')
  })

  test('are none once the record names every step', async () => {
    const report = await check(repository(record('0001-first', '0002-second')))

    expect(report.steps).toEqual([])
    expect(finding(report, 'upgrade-steps')).toMatchObject({ ok: true, fix: null })
  })

  test('are not held up by a recorded step the plugin no longer has', async () => {
    const report = await check(repository(record('0000-replaced', '0001-first', '0002-second')))

    expect(report.steps).toEqual([])
    expect(finding(report, 'upgrade-steps').ok).toBe(true)
  })

  // 0.3.0 shipped `0001-release-commit-message`, which applied only where the recent
  // commits followed Conventional Commits. A repository whose commits didn't recorded
  // it all the same, and was never asked again once they did.
  test('include the step that replaced the one 0.3.0 shipped, for a record that names that one', async () => {
    const plugin = installPlugin({ steps: shippedSteps() })

    const report = await check(repository(record('0001-release-commit-message')), { plugin })

    expect(report.steps.map((step) => step.id)).toContain('0002-version-commit-message')
    expect(finding(report, 'upgrade-steps').ok).toBe(false)
  })

  test('are told apart by their whole name where two share a number', async () => {
    const plugin = installPlugin({
      steps: {
        '0004-from-dev.md': stepFile('One', false),
        '0004-hotfix.md': stepFile('Two', false),
      },
    })

    const report = await check(repository(record('0004-hotfix')), { plugin })

    expect(report.steps.map((step) => step.id)).toEqual(['0004-from-dev'])
  })

  test('count only files named as steps', async () => {
    const plugin = installPlugin({
      steps: { ...STEPS, 'README.md': '# Not a step\n', 'notes.txt': 'nor this\n' },
    })

    const report = await check(repository(), { plugin })

    expect(report.steps.map((step) => step.id)).toEqual(['0001-first', '0002-second'])
  })

  test('are none for a plugin that ships no steps', async () => {
    const report = await check(repository(), { plugin: installPlugin({ steps: null }) })

    expect(report.steps).toEqual([])
    expect(finding(report, 'upgrade-steps').ok).toBe(true)
  })

  test('are not guessed at when the record could not be read', async () => {
    const report = await check(repository({ [RECORD]: { status: 500 } }))

    expect(report.recorded).toBeNull()
    expect(report.steps).toEqual([])
    const steps = finding(report, 'upgrade-steps')
    expect(steps.ok).toBeNull()
    expect(steps.summary).toContain('Not checked')
    expect(steps.fix).toBeNull()
  })

  test.each([
    ['text that is not JSON', 'not json'],
    ['a list where the object goes', '["0001-first"]'],
    ['ids that are not text', '{"upgrades_reviewed": [1, 2]}'],
    ['no list of reviewed steps', '{"version": "1.4.0"}'],
  ])('are not worked out from a record holding %s', async (_, text) => {
    const result = await run(repository({ [RECORD]: { text } }))

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('upgrade-check: ')
    expect(result.stderr).toContain('.github/developer-toolkit.json')
    expect(result.stderr).toContain('upgrades_reviewed')
  })
})

describe('a record that still has its name from before 0.4.0', () => {
  function formerRecord(...ids: string[]): Routes {
    return { [FORMER_RECORD]: { text: JSON.stringify({ upgrades_reviewed: ids }) } }
  }

  test('counts the steps it names where the repository has no record by the new name', async () => {
    const report = await check(repository(formerRecord('0001-first')))

    expect(report.recorded).toBe(true)
    expect(report.steps.map((step) => step.id)).toEqual(['0002-second'])
  })

  test('is passed over where the repository has a record by the new name too', async () => {
    const report = await check(
      repository({ ...formerRecord('0001-first'), ...record('0001-first', '0002-second') }),
    )

    expect(report.steps).toEqual([])
    const asked = githubRequests(sandbox).map((request) => `${request.method} ${request.path}`)
    expect(asked).toContain(RECORD)
    expect(asked).not.toContain(FORMER_RECORD)
  })

  test('brings the step that renames it, and none of the steps it names', async () => {
    const plugin = installPlugin({ steps: shippedSteps() })
    const shipped = Object.keys(shippedSteps()).map((name) => name.replace(/\.md$/, ''))
    const renaming = '0003-record-file-name'
    const others = shipped.filter((id) => id !== renaming)

    const report = await check(repository(formerRecord(...others)), { plugin })

    expect(report.steps.map((step) => step.id)).toEqual([renaming])
  })

  test('is not guessed at when it could not be read', async () => {
    const report = await check(repository({ [FORMER_RECORD]: { status: 500 } }))

    expect(report.recorded).toBeNull()
    expect(report.steps).toEqual([])
    const steps = finding(report, 'upgrade-steps')
    expect(steps.ok).toBeNull()
    expect(steps.summary).toContain('.github/solo-developer-toolkit.json')
  })

  test('is named when it makes no sense', async () => {
    const result = await run(repository({ [FORMER_RECORD]: { text: 'not json' } }))

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('.github/solo-developer-toolkit.json')
  })
})

describe('whether the plugin is the latest release', () => {
  test('holds when the two versions are the same', async () => {
    const report = await check(repository())

    expect(report.installed).toBe('1.4.0')
    expect(report.latest).toBe('1.4.0')
    expect(finding(report, 'plugin-current')).toMatchObject({ ok: true, fix: null })
  })

  test('fails when a later release exists, and says how to get it', async () => {
    const report = await check(repository({ [LATEST]: { body: { tag_name: 'v1.5.0' } } }))

    const current = finding(report, 'plugin-current')
    expect(report.latest).toBe('1.5.0')
    expect(current.ok).toBe(false)
    expect(current.summary).toContain('1.4.0')
    expect(current.summary).toContain('1.5.0')
    expect(current.fix).toBe(
      'manual: claude plugin update dtk-dev-tools@developer-toolkit, then the same for dtk-maintainer-tools and, where it is installed, dtk-bot; then start a new session',
    )
  })

  test('reads .antigravity-plugin/plugin.json and prints the agy update command in Antigravity', async () => {
    for (const manifests of [
      ['.antigravity-plugin'] as const,
      ['.claude-plugin', '.antigravity-plugin'] as const,
    ]) {
      const plugin = installPlugin({ version: '1.4.0', manifests: [...manifests] })
      const report = await check(repository({ [LATEST]: { body: { tag_name: 'v1.5.0' } } }), {
        plugin,
        env: { ANTIGRAVITY_AGENT: '1' },
      })

      const current = finding(report, 'plugin-current')
      expect(report.installed).toBe('1.4.0')
      expect(current.ok).toBe(false)
      expect(current.fix).toBe(
        'manual: agy plugin install https://github.com/slowdini/developer-toolkit/tree/main/plugins/dtk-dev-tools, then the same for plugins/dtk-maintainer-tools and, where it is installed, plugins/dtk-bot; then start a new session',
      )
    }
  })

  test('compares the versions as numbers', async () => {
    const report = await check(repository({ [LATEST]: { body: { tag_name: 'v1.10.0' } } }))

    expect(finding(report, 'plugin-current').ok).toBe(false)
  })

  test('holds for a plugin that is ahead of the latest release', async () => {
    const report = await check(repository({ [LATEST]: { body: { tag_name: 'v1.3.9' } } }))

    expect(finding(report, 'plugin-current').ok).toBe(true)
  })

  test.each([
    ['GitHub gives no answer', { status: 500 }],
    ['the toolkit has no release', { status: 404 }],
    ['the latest release has a tag that is not a version', { body: { tag_name: 'nightly' } }],
  ])('is not checked when %s, and the steps still are', async (_, answer) => {
    const report = await check(repository({ [LATEST]: answer }))

    expect(report.latest).toBeNull()
    const current = finding(report, 'plugin-current')
    expect(current.ok).toBeNull()
    expect(current.summary).toContain('Not checked')
    expect(report.steps).toHaveLength(2)
  })
})

describe('an upgrade pull request that is already open', () => {
  test('is named with its number and address', async () => {
    const pull = { number: 31, html_url: 'https://github.com/acme/widgets/pull/31' }

    const report = await check(repository({ [OPEN_PR]: { body: [pull] } }))

    expect(report.open_pr).toEqual({ number: 31, url: 'https://github.com/acme/widgets/pull/31' })
  })

  test('is null where there is none', async () => {
    expect((await check(repository())).open_pr).toBeNull()
  })
})

describe('upgrade-check', () => {
  test('asks GitHub as the user, never with the token of the session', async () => {
    await check(repository(record('0001-first')))

    const requests = githubRequests(sandbox)
    expect(requests.map((request) => `${request.method} ${request.path}`).sort()).toEqual(
      [at(''), LATEST, OPEN_PR, RECORD].sort(),
    )
    expect(requests.every((request) => request.asUser && !request.hadToken)).toBe(true)
  })

  test('takes the repository of the current directory when none is named', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')

    const report = await check(repository(), { args: [], cwd: repo })

    expect(report.repo).toBe(REPO)
  })

  test('reads the record from the default branch, whatever it is called', async () => {
    const report = await check({
      ...repository(),
      [at('')]: { body: { full_name: REPO, default_branch: 'trunk' } },
      [at('contents/.github/developer-toolkit.json?ref=trunk')]: {
        text: JSON.stringify({ upgrades_reviewed: ['0001-first', '0002-second'] }),
      },
    })

    expect(report.steps).toEqual([])
  })

  test('fails for a repository it cannot read', async () => {
    const result = await run({ [LATEST]: { body: { tag_name: 'v1.4.0' } } })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(`upgrade-check: couldn't read ${REPO} as you`)
  })

  test.each([
    [['not a repository'], 'not a GitHub repository name'],
    [[REPO, 'acme/gadgets'], 'too many arguments'],
    [['--fix'], 'unknown option'],
  ])('refuses the arguments %j', async (args, message) => {
    const result = await run(repository(), { args })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(message)
    expect(githubRequests(sandbox)).toEqual([])
  })
})
