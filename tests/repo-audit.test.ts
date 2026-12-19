import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { initRepo, setUpBot, stubGitHubApi } from './helpers/bot.ts'
import {
  at,
  baselineRepo,
  baselineRuleset,
  githubRequests,
  REPO,
  type Routes,
  rulesAt,
  rulesFor,
} from './helpers/github.ts'
import { ADMIN, EXEMPT_ADMIN } from './helpers/repo-apply.ts'
import { finding, notOk, runAudit } from './helpers/repo-audit.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

const audit = (routes: Routes, options?: { cwd?: string; args?: string[] }) =>
  runAudit(sandbox, routes, options)

/** The baseline repository with the rules of one of its rulesets changed. */
function withRules(
  which: 'default' | 'main',
  change: (rules: Array<{ type: string; parameters?: Record<string, unknown> }>) => unknown,
  extra: Record<string, unknown> = {},
): Routes {
  const routes = baselineRepo()
  const [file, id, branch] =
    which === 'default'
      ? (['default-branch.json', 1, 'dev'] as const)
      : (['main.json', 2, 'main'] as const)
  const ruleset = { ...baselineRuleset(file, id), ...extra }
  ruleset.rules = (change(ruleset.rules) ?? ruleset.rules) as typeof ruleset.rules
  routes[at(`rulesets/${id}`)] = { body: ruleset }
  const others = which === 'main' ? rulesFor(baselineRuleset('main-updates.json', 3)) : []
  routes[rulesAt(branch)] = { body: [...rulesFor(ruleset), ...others] }
  return routes
}

/** The baseline repository with the bypass list of the ruleset on updates to main changed. */
function withUpdatesBypass(bypass_actors: unknown[]): Routes {
  const routes = baselineRepo()
  routes[at('rulesets/3')] = { body: { ...baselineRuleset('main-updates.json', 3), bypass_actors } }
  return routes
}

function parameters(
  rules: Array<{ type: string; parameters?: Record<string, unknown> }>,
  type: string,
): Record<string, unknown> {
  const rule = rules.find((entry) => entry.type === type)
  if (rule?.parameters === undefined) throw new Error(`no ${type} rule`)
  return rule.parameters
}

describe('a repository that matches the baseline', () => {
  test('has nothing to fix in any layer', async () => {
    const { result, report } = await audit(baselineRepo())

    expect(result.stderr).toBe('')
    expect(report?.repo).toBe(REPO)
    expect(report?.default_branch).toBe('dev')
    expect(report?.visibility).toBe('public')
    expect(notOk(report)).toEqual([])
    expect(new Set(report?.findings.map((entry) => entry.layer))).toEqual(new Set(['A', 'B', 'C']))
    expect(report?.findings.every((entry) => entry.ok !== true || entry.fix === null)).toBe(true)
  })

  test('only reads, and reads as the user rather than the bot', async () => {
    await audit(baselineRepo())

    const requests = githubRequests(sandbox)
    expect(requests.length).toBeGreaterThan(10)
    expect(requests.every((request) => request.method === 'GET')).toBe(true)
    expect(requests.every((request) => request.asUser && !request.hadToken)).toBe(true)
  })

  test('says how many approvals it audited for', async () => {
    const { report } = await audit(baselineRepo())

    expect(report?.approvals).toBe(1)
  })
})

describe('a repository where nobody approves pull requests', () => {
  const nobody = (routes: Routes) => audit(routes, { args: ['--approvals', '0', REPO] })

  test('flags a required approval that nobody is there to give', async () => {
    const { report } = await nobody(baselineRepo())

    expect(report?.approvals).toBe(0)
    expect(notOk(report)).toEqual(['default-approval'])
    expect(finding(report, 'default-approval').summary).toContain('nobody')
    expect(finding(report, 'default-approval').fix).toBe('repo-apply ruleset default --approvals 0')
  })

  test('passes a default branch that takes pull requests without an approval', async () => {
    const { report } = await nobody(
      withRules('default', (rules) => {
        parameters(rules, 'pull_request').required_approving_review_count = 0
        parameters(rules, 'pull_request').require_last_push_approval = false
      }),
    )

    expect(notOk(report)).toEqual([])
    expect(finding(report, 'default-approval').ok).toBe(true)
  })

  test('leaves out what only matters when someone approves', async () => {
    const { report } = await nobody(
      withRules('default', (rules) => rules.filter((rule) => rule.type !== 'pull_request')),
    )

    for (const id of ['default-last-push-approval', 'auto-merge']) {
      expect(finding(report, id).ok).toBeNull()
      expect(finding(report, id).summary).toStartWith("Doesn't apply")
    }
  })

  test('names fixes that keep the approval count at zero', async () => {
    const routes = withRules('default', (rules) => {
      parameters(rules, 'pull_request').required_approving_review_count = 0
      parameters(rules, 'required_status_checks').required_status_checks = []
    })
    ;(routes[at('')]?.body as Record<string, unknown>).delete_branch_on_merge = false

    const { report } = await nobody(routes)

    expect(finding(report, 'default-required-check').fix).toStartWith(
      'repo-apply ruleset default --approvals 0 --check NAME',
    )
    expect(finding(report, 'delete-branch-on-merge').fix).toBe('repo-apply flags --approvals 0')
  })

  test('takes 0 or 1 and nothing else', async () => {
    const { result } = await audit(baselineRepo(), { args: ['--approvals', '2', REPO] })

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('--approvals takes 0 or 1')
  })
})

describe('the bot pull request flow', () => {
  test('flags a default branch with no ruleset', async () => {
    const routes = baselineRepo()
    routes[rulesAt('dev')] = { body: [] }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(
      expect.arrayContaining(['default-ruleset', 'default-approval', 'default-protected']),
    )
    expect(finding(report, 'default-ruleset').fix).toBe('repo-apply ruleset default')
  })

  test('flags a ruleset that needs no approval, and auto-merge that would merge on green', async () => {
    const { report } = await audit(
      withRules('default', (rules) => rules.filter((rule) => rule.type !== 'pull_request')),
    )

    expect(finding(report, 'default-approval').ok).toBe(false)
    expect(finding(report, 'auto-merge').ok).toBe(false)
    expect(finding(report, 'auto-merge').summary).toContain('as soon as')
    expect(finding(report, 'auto-merge').fix).toBe('repo-apply ruleset default')
  })

  test('flags an approval that survives a later push', async () => {
    const { report } = await audit(
      withRules('default', (rules) => {
        parameters(rules, 'pull_request').require_last_push_approval = false
      }),
    )

    expect(notOk(report)).toEqual(['default-last-push-approval'])
  })

  test('flags a default branch that requires branches to be up to date', async () => {
    const { report } = await audit(
      withRules('default', (rules) => {
        parameters(rules, 'required_status_checks').strict_required_status_checks_policy = true
      }),
    )

    expect(notOk(report)).toEqual(['default-not-strict'])
    expect(finding(report, 'default-not-strict').fix).toBe('repo-apply ruleset default')
  })

  test('flags a default branch that can be deleted or force-pushed', async () => {
    const { report } = await audit(
      withRules('default', (rules) => rules.filter((rule) => rule.type !== 'non_fast_forward')),
    )

    expect(notOk(report)).toEqual(['default-protected'])
  })

  test('flags a ruleset that requires no status check', async () => {
    const { report } = await audit(
      withRules('default', (rules) =>
        rules.filter((rule) => rule.type !== 'required_status_checks'),
      ),
    )

    expect(notOk(report)).toEqual(['default-required-check'])
    expect(finding(report, 'default-required-check').fix).toContain(
      'repo-apply ruleset default --check',
    )
  })

  test('flags the repository flags that are off', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    repo.allow_auto_merge = false
    repo.delete_branch_on_merge = false

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['auto-merge', 'delete-branch-on-merge'])
    expect(finding(report, 'auto-merge').fix).toBe('repo-apply flags')
  })

  test('flags classic branch protection, which applies on top of the rulesets', async () => {
    const routes = baselineRepo()
    routes[at('branches/dev/protection')] = { body: { required_pull_request_reviews: {} } }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['classic-protection'])
    expect(finding(report, 'classic-protection').summary).toContain('dev')
  })

  test('says rulesets are unavailable on a private repository without a paid plan', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    repo.private = true
    repo.visibility = 'private'
    routes[at('rulesets?includes_parents=false&per_page=100')] = { status: 403 }
    routes[rulesAt('dev')] = { status: 403 }
    routes[rulesAt('main')] = { status: 403 }

    const { report } = await audit(routes)

    expect(finding(report, 'rulesets-available').ok).toBe(false)
    expect(finding(report, 'default-approval').ok).toBeNull()
    expect(finding(report, 'main-ruleset').ok).toBeNull()
    for (const id of ['main-no-bypass', 'main-merge-restricted', 'release-bump-can-push']) {
      expect(finding(report, id).ok).toBeNull()
      expect(finding(report, id).summary).toContain("rulesets aren't available")
    }
  })

  test('audits the repository of the clone it runs in, and leaves the clone and the bot to github-bot check', async () => {
    setUpBot(sandbox)
    stubGitHubApi(sandbox, { installed: false })
    const clone = await initRepo(sandbox, 'git@github.com:acme/widgets.git')

    const { report } = await audit(baselineRepo(), { cwd: clone, args: [] })

    expect(report?.repo).toBe(REPO)
    expect(notOk(report)).toEqual([])
    const ids = report?.findings.map((entry) => entry.id) ?? []
    expect(ids).not.toContain('remote-https')
    expect(ids).not.toContain('app-installed')
  })
})

describe('the release flow', () => {
  const ENV = 'environments/release-pr'

  test('flags a default branch that is not dev', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    repo.default_branch = 'main'
    const mainRuleset = baselineRuleset('main.json', 2)
    routes[rulesAt('main')] = { body: rulesFor(mainRuleset) }
    routes[at('contents/.github/workflows?ref=main')] = { body: [] }

    const { report } = await audit(routes)

    expect(finding(report, 'default-branch-dev').ok).toBe(false)
    expect(finding(report, 'default-branch-dev').fix).toBe('repo-apply default-branch dev')
  })

  test('flags main requiring branches to be up to date, which forces back-merges', async () => {
    const { report } = await audit(
      withRules('main', (rules) => {
        parameters(rules, 'required_status_checks').strict_required_status_checks_policy = true
      }),
    )

    expect(notOk(report)).toEqual(['main-not-strict'])
    expect(finding(report, 'main-not-strict').fix).toBe('repo-apply ruleset main')
  })

  test('flags main accepting squash or rebase merges', async () => {
    const { report } = await audit(
      withRules('main', (rules) => {
        parameters(rules, 'pull_request').allowed_merge_methods = ['merge', 'squash']
      }),
    )

    expect(notOk(report)).toEqual(['main-merge-commits-only'])
  })

  test('flags main without the release guard as a required check', async () => {
    const { report } = await audit(
      withRules('main', (rules) => {
        parameters(rules, 'required_status_checks').required_status_checks = [{ context: 'Checks' }]
      }),
    )

    expect(notOk(report)).toEqual(['main-required-checks'])
  })

  test('flags a bypass on main, and no admin bypass on the default branch', async () => {
    const mainWithBypass = withRules('main', () => undefined, {
      bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
    })
    const defaultWithout = withRules('default', () => undefined, { bypass_actors: [] })

    const first = await audit(mainWithBypass)
    const second = await audit(defaultWithout)

    expect(notOk(first.report)).toEqual(['main-no-bypass'])
    expect(notOk(second.report)).toEqual(['release-bump-can-push'])
  })

  test('flags main taking a merge from anyone with write access', async () => {
    const routes = baselineRepo()
    routes[rulesAt('main')] = { body: rulesFor(baselineRuleset('main.json', 2)) }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['main-merge-restricted'])
    expect(finding(report, 'main-merge-restricted').summary).toContain('write access')
    expect(finding(report, 'main-merge-restricted').fix).toBe('repo-apply ruleset main-updates')
  })

  test.each([
    ['an app', { actor_id: 5984167, actor_type: 'Integration', bypass_mode: 'always' }],
    ['a deploy key', { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'always' }],
    ['the write role', { actor_id: 4, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' }],
  ])('flags %s that may update main next to the admins', async (_, actor) => {
    const { report } = await audit(withUpdatesBypass([EXEMPT_ADMIN, actor]))

    expect(notOk(report)).toEqual(['main-merge-restricted'])
    expect(finding(report, 'main-merge-restricted').fix).toBe('repo-apply ruleset main-updates')
  })

  test('flags main that nobody may update, where no release can merge', async () => {
    const { report } = await audit(withUpdatesBypass([]))

    expect(notOk(report)).toEqual(['main-merge-restricted'])
    expect(finding(report, 'main-merge-restricted').summary).toContain('no release can')
  })

  test('passes admins who have to ask for the bypass, and a team beside them', async () => {
    const team = { actor_id: 42, actor_type: 'Team', bypass_mode: 'pull_request' }

    const { report } = await audit(withUpdatesBypass([ADMIN, team]))

    expect(notOk(report)).toEqual([])
    expect(finding(report, 'main-merge-restricted').ok).toBe(true)
    expect(finding(report, 'main-no-bypass').ok).toBe(true)
  })

  test('does not say who may merge into main when the bypass list is hidden', async () => {
    const routes = baselineRepo()
    const { bypass_actors: _hidden, ...ruleset } = baselineRuleset('main-updates.json', 3)
    routes[at('rulesets/3')] = { body: ruleset }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual([])
    expect(finding(report, 'main-merge-restricted').ok).toBeNull()
    expect(finding(report, 'main-no-bypass').ok).toBe(true)
  })

  test('flags missing release workflows', async () => {
    const routes = baselineRepo()
    routes[at('contents/.github/workflows?ref=dev')] = { body: [{ name: 'ci.yml', type: 'file' }] }
    routes[at('actions/secrets?per_page=100')] = {
      body: { secrets: [{ name: 'RELEASE_PR_TOKEN' }] },
    }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(expect.arrayContaining(['release-workflows', 'unused-secrets']))
    expect(finding(report, 'release-workflows').summary).toContain('release-pr.yml')
    expect(finding(report, 'release-workflows').fix).toBe('file')
    // Nothing to say about how the release workflows are written while there are none.
    expect(finding(report, 'shared-actions').ok).toBeNull()
  })

  test('flags release workflows that carry their own copy of the logic', async () => {
    const routes = baselineRepo()
    routes[at('contents/.github/workflows/release.yml?ref=dev')] = {
      text: 'name: Release\njobs:\n  publish:\n    steps:\n      - run: gh release create\n',
    }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['shared-actions'])
    expect(finding(report, 'shared-actions').summary).toContain(
      'no workflow uses the shared `publish-release` action',
    )
  })

  test('flags a required check that no workflow job is named after', async () => {
    const routes = baselineRepo()
    const ci = routes[at('contents/.github/workflows/ci.yml?ref=dev')]?.text ?? ''
    routes[at('contents/.github/workflows/ci.yml?ref=dev')] = {
      text: ci.replace('name: Checks', 'name: Lint and test'),
    }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['check-names'])
    expect(finding(report, 'check-names').summary).toContain('Checks')
  })

  test('flags a missing release token, and leaves its expiry alone', async () => {
    const routes = baselineRepo()
    routes[at('actions/secrets?per_page=100')] = { body: { total_count: 0, secrets: [] } }
    routes[at(`${ENV}/secrets?per_page=100`)] = { body: { total_count: 0, secrets: [] } }
    delete routes[at('actions/variables/RELEASE_PR_TOKEN_EXPIRES')]

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['release-token'])
    expect(finding(report, 'release-token').fix).toStartWith('manual')
    expect(finding(report, 'release-token').fix).toContain('--env release-pr')
    expect(finding(report, 'release-token-expiry').ok).toBeNull()
  })

  test('flags a release token that is still a repository secret', async () => {
    const routes = baselineRepo()
    routes[at('actions/secrets?per_page=100')] = {
      body: { secrets: [{ name: 'RELEASE_PR_TOKEN' }] },
    }
    routes[at(`${ENV}/secrets?per_page=100`)] = { body: { total_count: 0, secrets: [] } }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['release-token-environment'])
    const environment = finding(report, 'release-token-environment')
    expect(environment.summary).toContain('repository secret')
    expect(environment.fix).toStartWith('manual')
    expect(environment.fix).toContain('--env release-pr')
    expect(environment.fix).toContain('revoke')
    expect(finding(report, 'release-token').ok).toBe(true)
  })

  test('flags a missing release-pr environment, which repo-apply sets up', async () => {
    const routes = baselineRepo()
    delete routes[at(ENV)]
    delete routes[at(`${ENV}/deployment-branch-policies?per_page=100`)]
    delete routes[at(`${ENV}/secrets?per_page=100`)]
    routes[at('actions/secrets?per_page=100')] = {
      body: { secrets: [{ name: 'RELEASE_PR_TOKEN' }] },
    }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['release-token-environment'])
    const environment = finding(report, 'release-token-environment')
    expect(environment.fix).toBe('repo-apply release-environment')
    expect(environment.summary).toContain('no `release-pr` environment')
    expect(environment.summary).toContain('repository secret')
    expect(finding(report, 'release-token').ok).toBe(true)
  })

  type Policy = { id: number; name: string; type: string }
  test.each<[string, Record<string, unknown> | undefined, Policy[] | undefined]>([
    ['every branch', { deployment_branch_policy: null }, undefined],
    [
      'any protected branch',
      { deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } },
      undefined,
    ],
    [
      'main as well',
      undefined,
      [
        { id: 1, name: 'dev', type: 'branch' },
        { id: 2, name: 'main', type: 'branch' },
      ],
    ],
    [
      'a tag named dev',
      undefined,
      [
        { id: 1, name: 'dev', type: 'branch' },
        { id: 2, name: 'dev', type: 'tag' },
      ],
    ],
  ])('flags a release-pr environment that %s may deploy to', async (_, environment, policies) => {
    const routes = baselineRepo()
    if (environment !== undefined) {
      routes[at(ENV)] = { body: { name: 'release-pr', protection_rules: [], ...environment } }
    }
    if (policies === undefined) {
      delete routes[at(`${ENV}/deployment-branch-policies?per_page=100`)]
    } else {
      routes[at(`${ENV}/deployment-branch-policies?per_page=100`)] = {
        body: { total_count: policies.length, branch_policies: policies },
      }
    }

    const { report } = await audit(routes)

    expect(finding(report, 'release-token-environment').ok).toBe(false)
    expect(finding(report, 'release-token-environment').fix).toBe('repo-apply release-environment')
  })

  test('flags a release-pr environment that no branch may deploy to', async () => {
    const routes = baselineRepo()
    routes[at(ENV)] = {
      body: {
        name: 'release-pr',
        protection_rules: [],
        deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      },
    }
    routes[at(`${ENV}/deployment-branch-policies?per_page=100`)] = {
      body: { total_count: 0, branch_policies: [] },
    }

    const { report } = await audit(routes)

    const environment = finding(report, 'release-token-environment')
    expect(environment.ok).toBe(false)
    expect(environment.fix).toBe('repo-apply release-environment')
    expect(environment.summary).toBe(
      "No branch may deploy to the `release-pr` environment, so the release workflow can't read the release token there.",
    )
  })

  test('counts a release token in the release-pr environment as set', async () => {
    const { report } = await audit(baselineRepo())

    expect(finding(report, 'release-token').ok).toBe(true)
    expect(finding(report, 'release-token').summary).toContain('release-pr')
    expect(finding(report, 'release-token-environment').ok).toBe(true)
  })

  test('says what is left on a private repository without a paid plan', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    repo.private = true
    repo.visibility = 'private'
    routes[at('rulesets?includes_parents=false&per_page=100')] = { status: 403 }
    routes[rulesAt('dev')] = { status: 403 }
    routes[rulesAt('main')] = { status: 403 }
    routes[at('actions/secrets?per_page=100')] = {
      body: { secrets: [{ name: 'RELEASE_PR_TOKEN' }] },
    }
    routes[at(ENV)] = { status: 403 }
    routes[at(`${ENV}/deployment-branch-policies?per_page=100`)] = { status: 403 }
    routes[at(`${ENV}/secrets?per_page=100`)] = { status: 403 }

    const { report } = await audit(routes)

    expect(finding(report, 'release-token-environment').ok).toBe(false)
    expect(finding(report, 'release-token-environment').fix).toStartWith('manual')
    expect(finding(report, 'release-token-environment').fix).toContain('Workflows permission')
    expect(finding(report, 'release-token').ok).toBe(true)
  })

  test('flags a release token with no recorded expiry', async () => {
    const routes = baselineRepo()
    delete routes[at('actions/variables/RELEASE_PR_TOKEN_EXPIRES')]

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['release-token-expiry'])
    expect(finding(report, 'release-token-expiry').fix).toContain('RELEASE_PR_TOKEN_EXPIRES')
  })

  test('flags a release token that expires within 14 days, and not one that has longer', async () => {
    const soon = baselineRepo()
    soon[at('actions/variables/RELEASE_PR_TOKEN_EXPIRES')] = { body: { value: '2026-12-10' } }
    const later = baselineRepo()
    later[at('actions/variables/RELEASE_PR_TOKEN_EXPIRES')] = { body: { value: '2026-12-20' } }
    const garbled = baselineRepo()
    garbled[at('actions/variables/RELEASE_PR_TOKEN_EXPIRES')] = { body: { value: 'next spring' } }

    const first = await audit(soon)
    const second = await audit(later)
    const third = await audit(garbled)

    expect(notOk(first.report)).toEqual(['release-token-expiry'])
    expect(finding(first.report, 'release-token-expiry').summary).toContain('2026-12-10')
    expect(notOk(second.report)).toEqual([])
    expect(notOk(third.report)).toEqual(['release-token-expiry'])
  })

  test('flags secrets that no workflow uses', async () => {
    const routes = baselineRepo()
    routes[at('actions/secrets?per_page=100')] = {
      body: { secrets: [{ name: 'RELEASE_PR_TOKEN' }, { name: 'OLD_NPM_TOKEN' }] },
    }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['release-token-environment', 'unused-secrets'])
    expect(finding(report, 'unused-secrets').summary).toContain('OLD_NPM_TOKEN')
    expect(finding(report, 'unused-secrets').summary).not.toContain('RELEASE_PR_TOKEN')
  })
})

describe('the security baseline', () => {
  test('flags every setting that is off and every file that is missing', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    repo.security_and_analysis = {
      secret_scanning: { status: 'disabled' },
      secret_scanning_push_protection: { status: 'disabled' },
    }
    delete routes[at('vulnerability-alerts')]
    routes[at('automated-security-fixes')] = { body: { enabled: false } }
    routes[at('private-vulnerability-reporting')] = { body: { enabled: false } }
    routes[at('immutable-releases')] = { body: { enabled: false, enforced_by_owner: false } }
    routes[at('actions/permissions/workflow')] = {
      body: { default_workflow_permissions: 'write', can_approve_pull_request_reviews: true },
    }
    delete routes[at('contents/.github/dependabot.yml?ref=dev')]
    delete routes[at('contents/SECURITY.md?ref=dev')]

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual([
      'dependabot-config',
      'dependabot-alerts',
      'security-updates',
      'secret-scanning',
      'push-protection',
      'private-vulnerability-reporting',
      'security-policy',
      'workflow-token-read-only',
      'immutable-releases',
    ])
    expect(finding(report, 'dependabot-alerts').fix).toBe('repo-apply security')
    expect(finding(report, 'immutable-releases').fix).toBe('repo-apply security')
    expect(finding(report, 'dependabot-config').fix).toBe('file')
  })

  // Without it, anyone who can push, the bot included, can move a published release's tag
  // to code nobody reviewed.
  test('flags releases that are not immutable, also when GitHub answers 404 for off', async () => {
    for (const answer of [
      { body: { enabled: false, enforced_by_owner: false } },
      { status: 404 },
    ]) {
      const routes = baselineRepo()
      routes[at('immutable-releases')] = answer

      const { report } = await audit(routes)

      expect(notOk(report)).toEqual(['immutable-releases'])
      expect(finding(report, 'immutable-releases').summary).toContain('tag')
    }
  })

  test('leaves immutable releases unknown when they cannot be read', async () => {
    const routes = baselineRepo()
    routes[at('immutable-releases')] = { status: 403 }

    const { report } = await audit(routes)

    expect(finding(report, 'immutable-releases').ok).toBeNull()
    expect(notOk(report)).toEqual([])
  })

  test('finds the policy and the Dependabot config under their other names', async () => {
    const routes = baselineRepo()
    delete routes[at('contents/.github/dependabot.yml?ref=dev')]
    delete routes[at('contents/SECURITY.md?ref=dev')]
    routes[at('contents/.github/dependabot.yaml?ref=dev')] = { body: { name: 'dependabot.yaml' } }
    routes[at('contents/.github/SECURITY.md?ref=dev')] = { body: { name: 'SECURITY.md' } }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual([])
  })

  test('leaves settings it is not allowed to read as unknown', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    delete repo.security_and_analysis
    repo.permissions = { admin: false }
    routes[at('actions/permissions/workflow')] = { status: 403 }

    const { report } = await audit(routes)

    expect(finding(report, 'secret-scanning').ok).toBeNull()
    expect(finding(report, 'secret-scanning').summary).toContain('admins only')
    expect(finding(report, 'workflow-token-read-only').ok).toBeNull()
    expect(notOk(report)).toEqual([])
  })

  test('says secret scanning needs a paid plan when GitHub leaves it out for an admin', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    delete repo.security_and_analysis
    repo.private = true
    repo.visibility = 'private'

    const { report } = await audit(routes)

    for (const id of ['secret-scanning', 'push-protection']) {
      expect(finding(report, id).ok).toBeNull()
      expect(finding(report, id).summary).toContain('paid plan')
    }
  })
})

describe('what it is given', () => {
  test('fails with a reason when the repository cannot be read', async () => {
    const { result } = await audit({})

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(`repo-audit: couldn't read ${REPO}`)
  })

  test('refuses something that is not an owner/repo name', async () => {
    const { result } = await audit(baselineRepo(), { args: ['../etc'] })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('not a GitHub repository name')
    expect(githubRequests(sandbox)).toEqual([])
  })
})
