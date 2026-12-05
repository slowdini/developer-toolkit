// repo-audit where a plain yes or no would be wrong: answers it couldn't read, rules
// that contradict each other, and checks or secrets that only look unused.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { initRepo, SCRIPTS, setUpBot, stubGitHubApi } from './helpers/bot.ts'
import {
  at,
  baselineRepo,
  baselineRuleset,
  githubRequests,
  type Routes,
  rulesAt,
  rulesFor,
} from './helpers/github.ts'
import { finding, notOk, runAudit } from './helpers/repo-audit.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const UNAVAILABLE = { status: 502 }
const CI = at('contents/.github/workflows/ci.yml?ref=dev')

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

const audit = (routes: Routes, options?: { cwd?: string; args?: string[] }) =>
  runAudit(sandbox, routes, options)

function unknown(report: Parameters<typeof finding>[0], ids: string[]): void {
  for (const id of ids) {
    expect([id, finding(report, id).ok]).toEqual([id, null])
    expect(finding(report, id).summary).toStartWith('Not checked')
  }
}

describe('an answer it could not read', () => {
  test('is not taken for rulesets that need a paid plan', async () => {
    const routes = baselineRepo()
    routes[at('rulesets?includes_parents=false&per_page=100')] = UNAVAILABLE

    const { report } = await audit(routes)

    unknown(report, ['rulesets-available', 'default-approval', 'main-ruleset'])
    expect(finding(report, 'rulesets-available').summary).not.toContain('paid plan')
  })

  test('is not taken for a branch without rules', async () => {
    const routes = baselineRepo()
    routes[rulesAt('dev')] = UNAVAILABLE

    const { report } = await audit(routes)

    unknown(report, [
      'default-ruleset',
      'default-approval',
      'default-last-push-approval',
      'default-protected',
      'default-required-check',
      'default-not-strict',
      'auto-merge',
      'release-bump-can-push',
    ])
    expect(finding(report, 'main-ruleset').ok).toBe(true)
    expect(notOk(report)).toEqual([])
  })

  test('is not taken for a missing release token', async () => {
    const routes = baselineRepo()
    routes[at('actions/secrets?per_page=100')] = { status: 403 }

    const { report } = await audit(routes)

    unknown(report, ['release-token', 'release-token-expiry', 'unused-secrets'])
    expect(notOk(report)).toEqual([])
  })

  test('is not taken for a missing file, branch, variable or workflow', async () => {
    const routes = baselineRepo()
    routes[at('contents/SECURITY.md?ref=dev')] = UNAVAILABLE
    routes[at('contents/.github/dependabot.yml?ref=dev')] = UNAVAILABLE
    routes[at('branches/main')] = UNAVAILABLE
    routes[at('actions/variables/RELEASE_PR_TOKEN_EXPIRES')] = UNAVAILABLE
    routes[at('contents/.github/workflows?ref=dev')] = UNAVAILABLE

    const { report } = await audit(routes)

    unknown(report, [
      'security-policy',
      'dependabot-config',
      'main-branch',
      'release-token-expiry',
      'release-workflows',
      'shared-actions',
      'check-names',
      'unused-secrets',
    ])
    expect(notOk(report)).toEqual([])
  })

  test('is not taken for flags that are off when GitHub leaves them out', async () => {
    const routes = baselineRepo()
    const repo = routes[at('')]?.body as Record<string, unknown>
    delete repo.allow_auto_merge
    delete repo.delete_branch_on_merge
    repo.permissions = { admin: false, push: false }

    const { report } = await audit(routes)

    unknown(report, ['auto-merge', 'delete-branch-on-merge'])
  })

  test('still reads as the user when the session has the bot’s token', async () => {
    await audit(baselineRepo())

    const requests = githubRequests(sandbox)
    expect(requests.length).toBeGreaterThan(10)
    expect(requests.every((request) => request.asUser && !request.hadToken)).toBe(true)
  })
})

describe('rules on main that stop a release', () => {
  test('flags a linear history, which rules out merge commits', async () => {
    const ruleset = baselineRuleset('main.json', 2)
    ruleset.rules.push({ type: 'required_linear_history' })
    const routes = baselineRepo()
    routes[at('rulesets/2')] = { body: ruleset }
    routes[rulesAt('main')] = { body: rulesFor(ruleset) }

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['main-merge-commits-only'])
    expect(finding(report, 'main-merge-commits-only').summary).toContain('linear history')
    expect(finding(report, 'main-merge-commits-only').fix).toStartWith('manual')
  })

  test('flags a repository that does not allow merge commits', async () => {
    const routes = baselineRepo()
    ;(routes[at('')]?.body as Record<string, unknown>).allow_merge_commit = false

    const { report } = await audit(routes)

    expect(notOk(report)).toEqual(['main-merge-commits-only'])
    expect(finding(report, 'main-merge-commits-only').fix).toContain('allow_merge_commit=true')
  })

  test('does not call main free of bypasses when no ruleset covers it', async () => {
    const routes = baselineRepo()
    routes[rulesAt('main')] = { body: [] }

    const { report } = await audit(routes)

    expect(finding(report, 'main-ruleset').ok).toBe(false)
    unknown(report, ['main-no-bypass'])
  })
})

describe('required checks and the jobs behind them', () => {
  function requiring(checks: Array<Record<string, unknown>>, ci?: string): Routes {
    const ruleset = baselineRuleset('default-branch.json', 1)
    const rule = ruleset.rules.find((entry) => entry.type === 'required_status_checks')
    if (rule?.parameters === undefined) throw new Error('the baseline requires no check')
    rule.parameters.required_status_checks = checks
    const routes = baselineRepo()
    routes[at('rulesets/1')] = { body: ruleset }
    routes[rulesAt('dev')] = { body: rulesFor(ruleset) }
    if (ci !== undefined) routes[CI] = { text: ci }
    return routes
  }

  test('leaves a check that another service reports alone', async () => {
    const { report } = await audit(
      requiring([
        { context: 'Checks', integration_id: 15368 },
        { context: 'ci/circleci: build', integration_id: 302869 },
      ]),
    )

    expect(notOk(report)).toEqual([])
  })

  test('flags the id of a job that reports under its name, and a step name', async () => {
    const { report } = await audit(requiring([{ context: 'checks' }, { context: 'Lint' }]))
    const ci = baselineRepo()[CI]?.text ?? ''
    const steps = await audit(
      requiring(
        [{ context: 'Lint' }],
        ci.replace('      - uses:', '      - name: Lint\n        uses:'),
      ),
    )

    expect(notOk(report)).toEqual(['check-names'])
    expect(finding(report, 'check-names').summary).toContain('`checks`')
    expect(notOk(steps.report)).toEqual(['check-names'])
  })

  test('takes a job of a called workflow by its caller', async () => {
    const ci = `${baselineRepo()[CI]?.text ?? ''}  tests:\n    uses: ./.github/workflows/tests.yml\n`

    const { report } = await audit(requiring([{ context: 'tests / Unit tests' }], ci))

    expect(notOk(report)).toEqual([])
  })
})

describe('secrets that only look unused', () => {
  function withSecret(workflow: string): Routes {
    const routes = baselineRepo()
    routes[at('actions/secrets?per_page=100')] = {
      body: { secrets: [{ name: 'RELEASE_PR_TOKEN' }, { name: 'NPM_TOKEN' }] },
    }
    routes[CI] = { text: `${routes[CI]?.text ?? ''}${workflow}` }
    return routes
  }

  test('counts a secret read in brackets or in another case', async () => {
    const brackets = await audit(
      withSecret(`        env:\n          T: \${{ secrets['NPM_TOKEN'] }}\n`),
    )
    const lower = await audit(withSecret(`        env:\n          T: \${{ SECRETS.npm_token }}\n`))

    expect(notOk(brackets.report)).toEqual([])
    expect(notOk(lower.report)).toEqual([])
  })

  test('cannot tell when a workflow hands every secret to another one', async () => {
    const { report } = await audit(
      withSecret('  publish:\n    uses: ./.github/workflows/publish.yml\n    secrets: inherit\n'),
    )

    unknown(report, ['unused-secrets'])
  })
})

describe('whether the App is installed', () => {
  test('asks about this repository, whatever token is cached for its owner', async () => {
    setUpBot(sandbox)
    const clone = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    // From here on a token for another repository of the same owner is cached.
    const cached = await sandbox.run([join(SCRIPTS, 'github-bot'), 'token', 'acme/other'])
    expect(cached.code).toBe(0)
    stubGitHubApi(sandbox, { installed: false })

    const { report } = await audit(baselineRepo(), { cwd: clone, args: [] })

    expect(finding(report, 'app-installed').ok).toBe(false)
  })
})
