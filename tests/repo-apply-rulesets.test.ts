import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  at,
  baselineRepo,
  baselineRuleset,
  REPO,
  type Routes,
  rulesAt,
  rulesFor,
} from './helpers/github.ts'
import {
  ADMIN,
  contexts,
  covering,
  legacy,
  on,
  REFUSED,
  repoApply,
  rule,
  sent,
  types,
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

describe('ruleset default', () => {
  test('creates the baseline ruleset, without a required check, when none covers the default branch', async () => {
    const result = await apply(covering('dev', []), ['ruleset', 'default'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Created the ruleset "default branch"')
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST repos/${REPO}/rulesets`,
    ])
    const { id: _id, ...baseline } = baselineRuleset('default-branch.json', 0)
    expect(sent(writes()[0])).toEqual({
      ...baseline,
      rules: baseline.rules.filter((entry) => entry.type !== 'required_status_checks'),
    })
  })

  test('requires the checks it is given', async () => {
    await apply(covering('dev', []), [
      'ruleset',
      'default',
      '--check',
      'Checks',
      '--check',
      'Release guard',
    ])

    const body = sent(writes()[0])
    expect(contexts(body)).toEqual(['Checks', 'Release guard'])
    expect(rule(body, 'required_status_checks').parameters).toMatchObject({
      strict_required_status_checks_policy: false,
      required_status_checks: [
        { context: 'Checks', integration_id: 15368 },
        { context: 'Release guard', integration_id: 15368 },
      ],
    })
  })

  test('brings the ruleset that covers the default branch up to the baseline and keeps the rest of it', async () => {
    const existing = legacy(7, 'protect dev', [
      {
        type: 'pull_request',
        parameters: {
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: true,
          require_last_push_approval: false,
        },
      },
      { type: 'required_linear_history' },
    ])

    const result = await apply(covering('dev', [existing]), ['ruleset', 'default'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Updated the ruleset "protect dev"')
    expect(result.stdout).toContain('required_approving_review_count')
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `PUT repos/${REPO}/rulesets/7`,
    ])
    const body = sent(writes()[0])
    expect(body.name).toBe('protect dev')
    expect(body.conditions).toEqual(existing.conditions)
    expect(body.bypass_actors).toEqual([ADMIN])
    expect(types(body).sort()).toEqual([
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_linear_history',
    ])
    expect(rule(body, 'pull_request').parameters).toEqual({
      required_approving_review_count: 1,
      dismiss_stale_reviews_on_push: true,
      require_last_push_approval: true,
    })
    expect(Object.keys(body).sort()).toEqual([
      'bypass_actors',
      'conditions',
      'enforcement',
      'name',
      'rules',
      'target',
    ])
  })

  test('keeps an approval count above one, and bypass entries that are already there', async () => {
    const team = { actor_id: 42, actor_type: 'Team', bypass_mode: 'pull_request' }
    const existing = legacy(
      7,
      'protect dev',
      [{ type: 'pull_request', parameters: { required_approving_review_count: 2 } }],
      { bypass_actors: [team] },
    )

    await apply(covering('dev', [existing]), ['ruleset', 'default'])

    const body = sent(writes()[0])
    expect(rule(body, 'pull_request').parameters?.required_approving_review_count).toBe(2)
    expect(body.bypass_actors).toEqual([team, ADMIN])
  })

  test('with --approvals 0, creates a ruleset that takes pull requests without an approval', async () => {
    const result = await apply(covering('dev', []), ['ruleset', 'default', '--approvals', '0'])

    expect(result.code).toBe(0)
    const body = sent(writes()[0])
    expect(rule(body, 'pull_request').parameters).toMatchObject({
      required_approving_review_count: 0,
      require_last_push_approval: false,
    })
  })

  test('with --approvals 0, lowers an approval count that nobody is there to meet, and says so', async () => {
    const existing = legacy(7, 'protect dev', [
      {
        type: 'pull_request',
        parameters: { required_approving_review_count: 2, require_last_push_approval: true },
      },
    ])

    const dryRun = await apply(covering('dev', [existing]), [
      '--dry-run',
      'ruleset',
      'default',
      '--approvals',
      '0',
    ])
    expect(dryRun.stdout).toContain('required_approving_review_count becomes 0')
    expect(dryRun.stdout).toContain('require_last_push_approval becomes false')
    expect(writes()).toEqual([])

    await apply(covering('dev', [existing]), ['ruleset', 'default', '--approvals', '0'])
    expect(rule(sent(writes()[0]), 'pull_request').parameters).toMatchObject({
      required_approving_review_count: 0,
      require_last_push_approval: false,
    })
  })

  test('takes --approvals 0 or 1, and only with ruleset default or flags', async () => {
    const two = await apply(covering('dev', []), ['ruleset', 'default', '--approvals', '2'])
    expect(two.code).not.toBe(0)
    expect(two.stderr).toContain('--approvals takes 0 or 1')

    const main = await apply(covering('dev', []), ['ruleset', 'main', '--approvals', '0'])
    expect(main.code).not.toBe(0)
    expect(main.stderr).toContain('--approvals goes with ruleset default or flags')
    expect(writes()).toEqual([])
  })

  test('adds a check without dropping the ones already required', async () => {
    const existing = legacy(7, 'protect dev', [
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [{ context: 'test' }],
        },
      },
    ])

    await apply(covering('dev', [existing]), ['ruleset', 'default', '--check', 'Checks'])

    const body = sent(writes()[0])
    expect(contexts(body)).toEqual(['test', 'Checks'])
  })

  test('stops requiring branches to be up to date, and says so in the dry run', async () => {
    const existing = legacy(7, 'protect dev', [
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [{ context: 'test' }],
        },
      },
    ])

    const dryRun = await apply(covering('dev', [existing]), ['--dry-run', 'ruleset', 'default'])
    expect(dryRun.stdout).toContain('strict_required_status_checks_policy becomes false')
    expect(writes()).toEqual([])

    await apply(covering('dev', [existing]), ['ruleset', 'default'])

    const body = sent(writes()[0])
    expect(contexts(body)).toEqual(['test'])
    expect(
      rule(body, 'required_status_checks').parameters?.strict_required_status_checks_policy,
    ).toBe(false)
  })

  test('writes nothing when the ruleset already matches', async () => {
    const result = await apply(baselineRepo(), ['ruleset', 'default'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('already matches')
    expect(writes()).toEqual([])
  })

  test('switches on a baseline ruleset that is disabled', async () => {
    const disabled = { ...baselineRuleset('default-branch.json', 7), enforcement: 'disabled' }

    await apply(covering('dev', [disabled]), ['ruleset', 'default'])

    expect(writes().map((request) => request.path)).toEqual([`repos/${REPO}/rulesets/7`])
    expect(sent(writes()[0]).enforcement).toBe('active')
  })

  test('refuses to choose between two rulesets, and takes the one it is given', async () => {
    const routes = covering('dev', [
      legacy(7, 'protect dev', [{ type: 'deletion' }]),
      legacy(8, 'reviews', [{ type: 'pull_request', parameters: {} }]),
    ])

    const refused = await apply(routes, ['ruleset', 'default'])

    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('protect dev')
    expect(refused.stderr).toContain('reviews')
    expect(refused.stderr).toContain('--ruleset')
    expect(writes()).toEqual([])

    const chosen = await apply(routes, ['ruleset', 'default', '--ruleset', '8'])

    expect(chosen.code).toBe(0)
    expect(writes().map((request) => request.path)).toEqual([`repos/${REPO}/rulesets/8`])
  })

  test('refuses a ruleset that covers main as well', async () => {
    const both = legacy(7, 'branches', [{ type: 'deletion' }])
    const routes = covering('dev', [both])
    routes[rulesAt('main')] = { body: rulesFor(both) }

    const result = await apply(routes, ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('"branches"')
    expect(result.stderr).toContain('main')
    expect(writes()).toEqual([])
  })

  test('refuses to require a check that no workflow job is named after', async () => {
    for (const dryRun of [[], ['--dry-run']]) {
      const result = await apply(covering('dev', []), [
        ...dryRun,
        'ruleset',
        'default',
        '--check',
        'Lint',
      ])

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('`Lint`')
      expect(result.stderr).toContain('no pull request could merge')
    }
    expect(writes()).toEqual([])
  })

  test('says what it would do with --dry-run, and writes nothing', async () => {
    const result = await apply(covering('dev', []), ['--dry-run', 'ruleset', 'default'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Would create the ruleset "default branch"')
    expect(result.stdout).toContain('pull_request')
    expect(writes()).toEqual([])
  })

  test('reports a refusal by GitHub', async () => {
    const routes = covering('dev', [])
    routes[on('POST', 'rulesets')] = REFUSED

    const result = await apply(routes, ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Resource not accessible by personal access token')
    expect(result.stdout).not.toContain('Created')
  })

  test('says so when rulesets are not available', async () => {
    const routes = withRepo({ private: true, visibility: 'private' })
    routes[at('rulesets?includes_parents=false&per_page=100')] = { status: 403 }

    const result = await apply(routes, ['ruleset', 'default'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('paid plan')
    expect(writes()).toEqual([])
  })
})

describe('ruleset main', () => {
  test('creates the baseline ruleset when none covers main', async () => {
    const result = await apply(covering('main', []), ['ruleset', 'main'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Created the ruleset "main"')
    const { id: _id, ...baseline } = baselineRuleset('main.json', 0)
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST repos/${REPO}/rulesets`,
    ])
    expect(sent(writes()[0])).toEqual(baseline)
  })

  test('removes what breaks the release flow from an existing ruleset', async () => {
    const existing = legacy(
      7,
      'protect main',
      [
        {
          type: 'pull_request',
          parameters: {
            required_approving_review_count: 1,
            require_last_push_approval: true,
            allowed_merge_methods: ['merge', 'squash', 'rebase'],
            required_review_thread_resolution: true,
          },
        },
        {
          type: 'required_status_checks',
          parameters: {
            strict_required_status_checks_policy: true,
            required_status_checks: [{ context: 'Checks', integration_id: 15368 }],
          },
        },
      ],
      { bypass_actors: [ADMIN], conditions: { ref_name: { include: ['refs/heads/main'] } } },
    )

    const result = await apply(covering('main', [existing]), ['ruleset', 'main'])

    expect(result.code).toBe(0)
    const body = sent(writes()[0])
    expect(writes().map((request) => request.path)).toEqual([`repos/${REPO}/rulesets/7`])
    expect(body.name).toBe('protect main')
    expect(body.bypass_actors).toEqual([])
    expect(types(body).sort()).toEqual([
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_status_checks',
    ])
    expect(rule(body, 'pull_request').parameters).toEqual({
      required_approving_review_count: 0,
      require_last_push_approval: false,
      allowed_merge_methods: ['merge'],
      required_review_thread_resolution: true,
    })
    expect(contexts(body)).toEqual(['Checks', 'Release guard'])
    expect(
      rule(body, 'required_status_checks').parameters?.strict_required_status_checks_policy,
    ).toBe(false)
  })

  test('refuses while the workflows lack the jobs main would require', async () => {
    const routes = covering('main', [])
    routes[at('contents/.github/workflows?ref=dev')] = { body: [{ name: 'ci.yml', type: 'file' }] }
    routes[at('contents/.github/workflows/ci.yml?ref=dev')] = {
      text: 'name: CI\njobs:\n  test:\n    name: Checks\n    runs-on: ubuntu-latest\n',
    }

    const result = await apply(routes, ['ruleset', 'main'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('`Release guard`')
    expect(result.stderr).not.toContain('`Checks`')
    expect(writes()).toEqual([])
  })

  test('refuses while main is the default branch', async () => {
    const routes = withRepo({ default_branch: 'main' })

    const result = await apply(routes, ['ruleset', 'main'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('repo-apply default-branch dev')
    expect(writes()).toEqual([])
  })

  test('writes nothing when the ruleset already matches', async () => {
    const result = await apply(baselineRepo(), ['ruleset', 'main'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('already matches')
    expect(writes()).toEqual([])
  })
})
