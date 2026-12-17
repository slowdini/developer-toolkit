// repo-apply on a repository that already has rules: which ruleset it takes, what it
// refuses to guess, and how it describes what an existing ruleset brings with it.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { at, baselineRuleset, REPO, type Routes, rulesAt, rulesFor } from './helpers/github.ts'
import {
  ADMIN,
  covering,
  legacy,
  on,
  repoApply,
  rule,
  sent,
  withRepo,
  writesOf,
} from './helpers/repo-apply.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const ON_MAIN = { conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } } }
const ON_RELEASES = { conditions: { ref_name: { include: ['refs/heads/release/*'], exclude: [] } } }
const UNAVAILABLE = { status: 502, body: { message: 'Server Error', status: '502' } }

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

const apply = (routes: Routes, args: string[]) => repoApply(sandbox, routes, args)
const writes = () => writesOf(sandbox)
const written = () => writes().map((request) => `${request.method} ${request.path}`)

describe('what it could not read', () => {
  test('refuses when the rules on the branch cannot be read', async () => {
    const routes = covering('dev', [legacy(7, 'protect dev', [{ type: 'deletion' }])])
    routes[rulesAt('dev')] = UNAVAILABLE

    const result = await apply(routes, ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("couldn't read the rules on `dev`")
    expect(writes()).toEqual([])
  })

  test('refuses when the rules on the other branch cannot be read', async () => {
    const both = legacy(7, 'branches', [{ type: 'deletion' }])
    const routes = covering('dev', [both])
    routes[rulesAt('main')] = UNAVAILABLE

    const result = await apply(routes, ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("couldn't read the rules on `main`")
    expect(writes()).toEqual([])
  })

  test('says the rulesets could not be read, not that they need a paid plan', async () => {
    const routes = covering('dev', [])
    routes[at('rulesets?includes_parents=false&per_page=100')] = UNAVAILABLE

    const result = await apply(routes, ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("couldn't read the rulesets")
    expect(result.stderr).not.toContain('paid plan')
    expect(writes()).toEqual([])
  })

  test('refuses to change a ruleset whose bypass list it cannot see', async () => {
    const { bypass_actors: _hidden, ...ruleset } = legacy(7, 'protect dev', [{ type: 'deletion' }])

    const result = await apply(covering('dev', [ruleset]), ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('bypass list')
    expect(writes()).toEqual([])
  })

  test('refuses to require a check while the workflows cannot be read', async () => {
    const routes = covering('dev', [])
    routes[at('contents/.github/workflows?ref=dev')] = UNAVAILABLE

    const result = await apply(routes, ['ruleset', 'default', '--check', 'Checks'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("couldn't read the workflows")
    expect(writes()).toEqual([])
  })
})

describe('which ruleset it changes', () => {
  test('refuses --ruleset for a ruleset that does not cover the branch', async () => {
    const releases = legacy(8, 'release branches', [{ type: 'deletion' }], ON_RELEASES)

    const result = await apply(covering('dev', [], [releases]), [
      '--dry-run',
      'ruleset',
      'default',
      '--ruleset',
      '8',
    ])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('"release branches"')
    expect(result.stderr).toContain("doesn't cover `dev`")
  })

  test('refuses --ruleset for a ruleset that is not there, or is for tags', async () => {
    const tags = legacy(8, 'release tags', [{ type: 'deletion' }], { target: 'tag' })
    const routes = covering('dev', [], [tags])

    const missing = await apply(routes, ['ruleset', 'default', '--ruleset', '99'])
    const forTags = await apply(routes, ['ruleset', 'default', '--ruleset', '8'])

    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('no ruleset 99')
    expect(forTags.code).toBe(1)
    expect(forTags.stderr).toContain('tags')
    expect(writes()).toEqual([])
  })

  test('takes the ruleset that covers the branch over one that only has the baseline name', async () => {
    const covers = legacy(7, 'protect dev', [{ type: 'deletion' }])
    const named = legacy(8, 'default branch', [{ type: 'deletion' }], ON_RELEASES)

    const result = await apply(covering('dev', [covers], [named]), ['ruleset', 'default'])

    expect(result.code).toBe(0)
    expect(written()).toEqual([`PUT repos/${REPO}/rulesets/7`])
  })

  test('refuses when a ruleset with the baseline name covers other branches', async () => {
    // Made for `main` while it was the default branch; `dev` is the default now.
    const named = legacy(8, 'main', [{ type: 'deletion' }], {
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    })
    const routes = covering('main', [], [named])
    routes[rulesAt('dev')] = { body: rulesFor(named) }

    const result = await apply(routes, ['ruleset', 'main'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('named "main"')
    expect(result.stderr).toContain("doesn't cover `main`")
    expect(result.stderr).not.toContain('as well as')
    expect(writes()).toEqual([])
  })

  test('refuses a switched-off ruleset with the baseline name that names other branches', async () => {
    const named = legacy(8, 'default branch', [{ type: 'deletion' }], {
      ...ON_RELEASES,
      enforcement: 'disabled',
    })

    const result = await apply(covering('dev', [], [named]), ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('named "default branch"')
    expect(writes()).toEqual([])
  })

  test('leaves a ruleset of the organization alone', async () => {
    const fromOrg = [{ type: 'deletion', ruleset_id: 50, ruleset_source_type: 'Organization' }]
    const alone = covering('dev', [])
    alone[rulesAt('dev')] = { body: fromOrg }
    const ours = legacy(7, 'protect dev', [{ type: 'deletion' }])
    const beside = covering('dev', [ours])
    beside[rulesAt('dev')] = { body: [...fromOrg, ...rulesFor(ours)] }

    const created = await apply(alone, ['ruleset', 'default'])
    const updated = await apply(beside, ['ruleset', 'default'])

    expect(created.code).toBe(0)
    expect(updated.code).toBe(0)
    expect(written()).toEqual([`POST repos/${REPO}/rulesets`, `PUT repos/${REPO}/rulesets/7`])
  })
})

describe('what it says it changes', () => {
  test('lists the rules that switching a ruleset on brings into force', async () => {
    const stale = { ...baselineRuleset('main.json', 7), enforcement: 'disabled' }
    const required = rule(stale, 'required_status_checks').parameters?.required_status_checks
    ;(required as unknown[]).push({ context: 'travis-ci/pr' })

    const result = await apply(covering('main', [stale]), ['--dry-run', 'ruleset', 'main'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('enforcement becomes active')
    expect(result.stdout).toContain('`travis-ci/pr`')
  })

  test('reports a missing admin bypass as a change', async () => {
    const noBypass = { ...baselineRuleset('default-branch.json', 7), bypass_actors: [] }

    const result = await apply(covering('dev', [noBypass]), ['ruleset', 'default'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('bypass list')
    expect(sent(writes()[0]).bypass_actors).toEqual([ADMIN])
  })

  test('says so when the changes reach more branches than the one asked about', async () => {
    const wide = legacy(7, 'working branches', [{ type: 'deletion' }], {
      conditions: {
        ref_name: { include: ['refs/heads/dev', 'refs/heads/release/*'], exclude: [] },
      },
    })
    const narrow = legacy(7, 'protect dev', [{ type: 'deletion' }])

    const reaching = await apply(covering('dev', [wide]), ['--dry-run', 'ruleset', 'default'])
    const contained = await apply(covering('dev', [narrow]), ['--dry-run', 'ruleset', 'default'])

    expect(reaching.code).toBe(0)
    expect(reaching.stdout).toContain('every branch this ruleset covers')
    expect(reaching.stdout).toContain('refs/heads/release/*')
    expect(contained.stdout).not.toContain('every branch this ruleset covers')
  })

  test('writes nothing with --dry-run when it would update a ruleset', async () => {
    const existing = legacy(7, 'protect dev', [{ type: 'deletion' }])

    const result = await apply(covering('dev', [existing]), ['--dry-run', 'ruleset', 'default'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Would update the ruleset "protect dev"')
    expect(writes()).toEqual([])
  })
})

describe('ruleset main on an existing ruleset', () => {
  test('refuses rules that no release could pass once nobody may bypass them', async () => {
    const strict = legacy(
      7,
      'protect main',
      [
        { type: 'required_linear_history' },
        { type: 'update' },
        { type: 'pull_request', parameters: { require_code_owner_review: true } },
      ],
      { ...ON_MAIN, bypass_actors: [ADMIN] },
    )

    for (const dryRun of [[], ['--dry-run']]) {
      const result = await apply(covering('main', [strict]), [...dryRun, 'ruleset', 'main'])

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('"protect main"')
      expect(result.stderr).toContain('required_linear_history')
      expect(result.stderr).toContain('repo-apply ruleset main-updates')
      expect(result.stderr).toContain('require_code_owner_review')
    }
    expect(writes()).toEqual([])
  })

  test('refuses while the repository does not allow merge commits', async () => {
    const routes = withRepo({ allow_merge_commit: false }, covering('main', []))

    const result = await apply(routes, ['ruleset', 'main'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('allow_merge_commit=true')
    expect(writes()).toEqual([])
  })
})

describe('the name of a required check', () => {
  const CI = `name: CI
on:
  pull_request:
jobs:
  checks:
    name: Checks
    runs-on: ubuntu-latest
    steps:
      - name: Install deps
        run: bun install
  lint:
    runs-on: ubuntu-latest
    steps:
      - run: bun run lint
  test:
    name: "Test #1" # on every system
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - run: bun test
  ci:
    uses: acme/workflows/.github/workflows/tests.yml@v1
`

  function check(name: string) {
    const routes = covering('dev', [])
    routes[at('contents/.github/workflows?ref=dev')] = { body: [{ name: 'ci.yml', type: 'file' }] }
    routes[at('contents/.github/workflows/ci.yml?ref=dev')] = { text: CI }
    routes[on('POST', 'rulesets')] = { body: { id: 9 } }
    return apply(routes, ['--dry-run', 'ruleset', 'default', '--check', name])
  }

  test('is a job name, the id of a job without one, a matrix job, or a called workflow', async () => {
    for (const name of ['Checks', 'lint', 'Test #1 (ubuntu-latest)', 'ci / Unit tests']) {
      const result = await check(name)

      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
    }
  })

  test('is not the id of a named job, a step, a workflow, or a key outside the jobs', async () => {
    for (const name of ['checks', 'Install deps', 'CI', 'pull_request', 'Unit tests', 'Test']) {
      const result = await check(name)

      expect(result.code).toBe(1)
      expect(result.stderr).toContain(`\`${name}\``)
    }
  })
})
