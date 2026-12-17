import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { baselineRepo, baselineRuleset, REPO, type Routes } from './helpers/github.ts'
import {
  ADMIN,
  covering,
  EXEMPT_ADMIN,
  legacy,
  repoApply,
  sent,
  withRepo,
  writesOf,
} from './helpers/repo-apply.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

const apply = (routes: Routes, args: string[]) => repoApply(sandbox, routes, args)
const writes = () => writesOf(sandbox)

describe('ruleset main-updates', () => {
  const ON_MAIN = { conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } } }
  const TEAM = { actor_id: 42, actor_type: 'Team', bypass_mode: 'pull_request' }
  const APP = { actor_id: 5984167, actor_type: 'Integration', bypass_mode: 'always' }
  const main = () => baselineRuleset('main.json', 2)

  test('creates a ruleset of its own next to the one that has the checks', async () => {
    const result = await apply(covering('main', [main()]), ['ruleset', 'main-updates'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Created the ruleset "main updates"')
    expect(result.stdout).toContain('repository admins are exempt, so only they can merge')
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST repos/${REPO}/rulesets`,
    ])
    const { id: _id, ...baseline } = baselineRuleset('main-updates.json', 0)
    expect(sent(writes()[0])).toEqual(baseline)
  })

  test('says what it would do with --dry-run, and writes nothing', async () => {
    const result = await apply(covering('main', [main()]), ['--dry-run', 'ruleset', 'main-updates'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Would create the ruleset "main updates"')
    expect(result.stdout).toContain('adds the rule update')
    expect(writes()).toEqual([])
  })

  test('switches on one that is disabled, and exempts the admins who had to ask for the bypass', async () => {
    const disabled = {
      ...baselineRuleset('main-updates.json', 7),
      enforcement: 'disabled',
      bypass_actors: [ADMIN],
    }

    const result = await apply(covering('main', [main(), disabled]), ['ruleset', 'main-updates'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('enforcement becomes active')
    expect(result.stdout).toContain('repository admins are exempt')
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `PUT repos/${REPO}/rulesets/7`,
    ])
    expect(sent(writes()[0])).toMatchObject({
      enforcement: 'active',
      bypass_actors: [EXEMPT_ADMIN],
      rules: [{ type: 'update' }],
    })
  })

  test('keeps a team on the bypass list, and takes off what anyone with write access could use', async () => {
    const write = { actor_id: 4, actor_type: 'RepositoryRole', bypass_mode: 'always' }
    const key = { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'always' }
    const existing = legacy(7, 'who ships', [{ type: 'update' }], {
      ...ON_MAIN,
      bypass_actors: [TEAM, APP, write, key],
    })

    const result = await apply(covering('main', [main(), existing]), ['ruleset', 'main-updates'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Still on it: Team 42.')
    expect(result.stdout).toContain('Taken off: app 5984167, the write role, deploy keys.')
    expect(result.stdout).not.toContain('only they can merge')
    expect(sent(writes()[0])).toMatchObject({
      name: 'who ships',
      bypass_actors: [TEAM, EXEMPT_ADMIN],
    })
  })

  test('refuses a ruleset of that name that has other rules, which admins would be exempt from', async () => {
    const mixed = legacy(7, 'main updates', [{ type: 'update' }, { type: 'deletion' }], ON_MAIN)

    const result = await apply(covering('main', [mixed]), ['ruleset', 'main-updates'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('"main updates"')
    expect(result.stderr).toContain('other rules')
    expect(writes()).toEqual([])
  })

  test('refuses --ruleset for a ruleset of the other kind, in both directions', async () => {
    const routes = covering('main', [main(), baselineRuleset('main-updates.json', 3)])

    const updates = await apply(routes, ['ruleset', 'main-updates', '--ruleset', '2'])
    const checks = await apply(routes, ['ruleset', 'main', '--ruleset', '3'])

    expect(updates.code).toBe(1)
    expect(updates.stderr).toContain('other rules')
    expect(checks.code).toBe(1)
    expect(checks.stderr).toContain('only says who may update')
    expect(writes()).toEqual([])
  })

  test('writes nothing when the ruleset already matches', async () => {
    const result = await apply(baselineRepo(), ['ruleset', 'main-updates'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('"main updates" already matches')
    expect(writes()).toEqual([])
  })

  test('refuses while main is the default branch', async () => {
    const routes = withRepo({ default_branch: 'main' })

    const result = await apply(routes, ['ruleset', 'main-updates'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('repo-apply default-branch dev')
    expect(writes()).toEqual([])
  })

  test('is left alone by ruleset main, which still brings the other ruleset up to the baseline', async () => {
    const drifted = legacy(7, 'protect main', [{ type: 'deletion' }], ON_MAIN)
    const updates = baselineRuleset('main-updates.json', 3)

    const result = await apply(covering('main', [drifted, updates]), ['ruleset', 'main'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `PUT repos/${REPO}/rulesets/7`,
    ])
  })
})
