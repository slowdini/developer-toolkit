import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  at,
  baselineRepo,
  baselineRuleset,
  githubRequests,
  REPO,
  type Routes,
  rulesAt,
  rulesFor,
  stubGitHub,
} from './helpers/github.ts'
import { on, REPO_APPLY, repoApply, sent, withRepo, writesOf } from './helpers/repo-apply.ts'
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

describe('flags', () => {
  const off = { allow_auto_merge: false, delete_branch_on_merge: false }
  const on_ = { allow_auto_merge: true, delete_branch_on_merge: true }

  test('turns on auto-merge and deleting merged branches when an approval is required', async () => {
    const routes = withRepo(off)
    routes[on('PATCH', '')] = { body: on_ }

    const result = await apply(routes, ['flags'])

    expect(result.code).toBe(0)
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `PATCH repos/${REPO}`,
    ])
    expect(sent(writes()[0])).toEqual(on_)
  })

  test('leaves auto-merge off while no approval is required, and says why', async () => {
    const routes = withRepo(off)
    routes[rulesAt('dev')] = { body: [{ type: 'deletion', ruleset_id: 1 }] }
    routes[on('PATCH', '')] = { body: { allow_auto_merge: false, delete_branch_on_merge: true } }

    const result = await apply(routes, ['flags'])

    expect(result.code).toBe(0)
    expect(sent(writes()[0])).toEqual({ delete_branch_on_merge: true })
    expect(result.stdout).toContain('repo-apply ruleset default')
  })

  test('says in a dry run that auto-merge follows once an approval is required', async () => {
    const routes = withRepo(off)
    routes[rulesAt('dev')] = { body: [{ type: 'deletion', ruleset_id: 1 }] }

    const result = await apply(routes, ['--dry-run', 'flags'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Would turn on: deleting merged branches.')
    expect(result.stdout).toContain('this piece turns it on')
  })

  test('refuses when it cannot read whether an approval is required', async () => {
    const routes = withRepo(off)
    routes[rulesAt('dev')] = { status: 502 }

    const result = await apply(routes, ['flags'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("couldn't read the rules on `dev`")
    expect(writes()).toEqual([])
  })

  test('leaves auto-merge off where there are no rulesets to require an approval', async () => {
    const routes = withRepo({ ...off, private: true, visibility: 'private' })
    routes[rulesAt('dev')] = { status: 403 }
    routes[on('PATCH', '')] = { body: { allow_auto_merge: false, delete_branch_on_merge: true } }

    const result = await apply(routes, ['flags'])

    expect(result.code).toBe(0)
    expect(sent(writes()[0])).toEqual({ delete_branch_on_merge: true })
  })

  test('with --approvals 0, leaves auto-merge alone and says nothing about it', async () => {
    const routes = withRepo(off)
    routes[rulesAt('dev')] = { body: [{ type: 'deletion', ruleset_id: 1 }] }
    routes[on('PATCH', '')] = { body: { allow_auto_merge: false, delete_branch_on_merge: true } }

    const result = await apply(routes, ['flags', '--approvals', '0'])

    expect(result.code).toBe(0)
    expect(sent(writes()[0])).toEqual({ delete_branch_on_merge: true })
    expect(result.stdout).not.toContain('auto-merge')
  })

  test('with --approvals 0, needs no rules to read', async () => {
    const routes = withRepo(off)
    routes[rulesAt('dev')] = { status: 502 }
    routes[on('PATCH', '')] = { body: { allow_auto_merge: false, delete_branch_on_merge: true } }

    const result = await apply(routes, ['flags', '--approvals', '0'])

    expect(result.code).toBe(0)
    expect(sent(writes()[0])).toEqual({ delete_branch_on_merge: true })
  })

  test('writes nothing when both are on', async () => {
    const result = await apply(baselineRepo(), ['flags'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('already')
    expect(writes()).toEqual([])
  })

  test('fails when GitHub leaves auto-merge off', async () => {
    const routes = withRepo({ ...off, private: true, visibility: 'private' })
    routes[on('PATCH', '')] = { body: { allow_auto_merge: false, delete_branch_on_merge: true } }

    const result = await apply(routes, ['flags'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('auto-merge')
  })
})

describe('security', () => {
  function everythingOff(fields: Record<string, unknown> = {}): Routes {
    const routes = withRepo({
      security_and_analysis: {
        secret_scanning: { status: 'disabled' },
        secret_scanning_push_protection: { status: 'disabled' },
      },
      ...fields,
    })
    delete routes[at('vulnerability-alerts')]
    routes[at('automated-security-fixes')] = { body: { enabled: false, paused: false } }
    routes[at('private-vulnerability-reporting')] = { body: { enabled: false } }
    routes[at('actions/permissions/workflow')] = {
      body: { default_workflow_permissions: 'write', can_approve_pull_request_reviews: true },
    }
    routes[on('PUT', 'vulnerability-alerts')] = { status: 204 }
    routes[on('PUT', 'automated-security-fixes')] = { status: 204 }
    routes[on('PATCH', '')] = { body: {} }
    routes[on('PUT', 'private-vulnerability-reporting')] = { status: 204 }
    routes[on('PUT', 'actions/permissions/workflow')] = { status: 204 }
    return routes
  }

  test('turns on every setting that is off, alerts before the updates that depend on them', async () => {
    const result = await apply(everythingOff(), ['security'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `PUT repos/${REPO}/vulnerability-alerts`,
      `PUT repos/${REPO}/automated-security-fixes`,
      `PATCH repos/${REPO}`,
      `PUT repos/${REPO}/private-vulnerability-reporting`,
      `PUT repos/${REPO}/actions/permissions/workflow`,
    ])
    expect(sent(writes()[2])).toEqual({
      security_and_analysis: {
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    })
    expect(sent(writes()[4])).toEqual({
      default_workflow_permissions: 'read',
      can_approve_pull_request_reviews: false,
    })
  })

  test('says what the workflow token setting takes away, and which workflows lean on it', async () => {
    const routes = everythingOff()
    routes[at('contents/.github/workflows/ci.yml?ref=dev')] = {
      text: 'name: CI\njobs:\n  checks:\n    runs-on: ubuntu-latest\n',
    }

    const result = await apply(routes, ['--dry-run', 'security'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('create or approve pull requests')
    expect(result.stdout).toContain('`ci.yml` set no `permissions:`')
    expect(result.stdout).not.toContain('`release.yml`')
  })

  test('does not offer to turn on a setting it could not read', async () => {
    const routes = everythingOff()
    routes[at('actions/permissions/workflow')] = { status: 502 }
    routes[at('automated-security-fixes')] = { status: 502 }

    const result = await apply(routes, ['--dry-run', 'security'])

    expect(result.code).toBe(1)
    expect(result.stdout).toContain('Would turn on: Dependabot alerts.')
    expect(result.stdout).not.toContain('Would turn on: Dependabot security updates')
    expect(result.stdout).not.toContain('Would turn on: a read-only')
    expect(result.stderr).toContain("couldn't read")
    expect(result.stderr).toContain('Dependabot security updates')
  })

  test('skips private vulnerability reporting on a private repository', async () => {
    const result = await apply(everythingOff({ private: true, visibility: 'private' }), [
      'security',
    ])

    expect(result.code).toBe(0)
    expect(writes().map((request) => request.path)).not.toContain(
      `repos/${REPO}/private-vulnerability-reporting`,
    )
  })

  test('skips secret scanning where GitHub does not offer it', async () => {
    const routes = everythingOff({ private: true, visibility: 'private' })
    const repo = routes[at('')]?.body as Record<string, unknown>
    delete repo.security_and_analysis

    const result = await apply(routes, ['security'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Skipped: secret scanning')
    expect(writes().map((request) => request.method)).not.toContain('PATCH')
  })

  test('writes nothing when everything is on', async () => {
    const result = await apply(baselineRepo(), ['security'])

    expect(result.code).toBe(0)
    expect(writes()).toEqual([])
  })

  test('carries on past a setting GitHub refuses, then fails and names it', async () => {
    const routes = everythingOff({ private: true, visibility: 'private' })
    routes[on('PATCH', '')] = {
      status: 422,
      body: { message: 'Secret scanning is not available for this repository.', status: '422' },
    }

    const result = await apply(routes, ['security'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Secret scanning is not available for this repository.')
    expect(writes().map((request) => request.path)).toContain(
      `repos/${REPO}/actions/permissions/workflow`,
    )
  })
})

describe('default-branch', () => {
  function trunkOnly(): Routes {
    const routes = withRepo({ default_branch: 'main' })
    routes[on('PATCH', '')] = { body: { default_branch: 'dev' } }
    return routes
  }

  test('makes an existing dev the default branch', async () => {
    const routes = trunkOnly()
    routes[at('branches/dev')] = { body: { name: 'dev' } }

    const result = await apply(routes, ['default-branch', 'dev'])

    expect(result.code).toBe(0)
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `PATCH repos/${REPO}`,
    ])
    expect(sent(writes()[0])).toEqual({ default_branch: 'dev' })
  })

  test('creates dev from the current default branch first when it is missing', async () => {
    const routes = trunkOnly()
    routes[at('git/ref/heads/main')] = { body: { object: { sha: 'abc123' } } }
    routes[on('POST', 'git/refs')] = { body: { ref: 'refs/heads/dev' } }

    const result = await apply(routes, ['default-branch', 'dev'])

    expect(result.code).toBe(0)
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST repos/${REPO}/git/refs`,
      `PATCH repos/${REPO}`,
    ])
    expect(sent(writes()[0])).toEqual({ ref: 'refs/heads/dev', sha: 'abc123' })
  })

  test('writes nothing when it is the default branch already', async () => {
    const result = await apply(baselineRepo(), ['default-branch', 'dev'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('already')
    expect(writes()).toEqual([])
  })

  test('rejects a name that is not a branch name', async () => {
    const result = await apply(trunkOnly(), ['default-branch', '../dev'])

    expect(result.code).not.toBe(0)
    expect(githubRequests(sandbox)).toEqual([])
  })
})

describe('every piece', () => {
  test('acts as the user rather than the bot', async () => {
    const routes = withRepo({ allow_auto_merge: false })
    routes[on('PATCH', '')] = { body: { allow_auto_merge: true, delete_branch_on_merge: true } }

    await apply(routes, ['flags'])

    const requests = githubRequests(sandbox)
    expect(writes().length).toBe(1)
    expect(requests.every((request) => request.asUser && !request.hadToken)).toBe(true)
  })

  test('refuses when the signed-in user is not an admin of the repository', async () => {
    const result = await apply(withRepo({ permissions: { admin: false } }), ['flags'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('admin')
    expect(writes()).toEqual([])
  })

  test('only reads with --dry-run', async () => {
    const drifted = withRepo({
      default_branch: 'main',
      allow_auto_merge: false,
      delete_branch_on_merge: false,
      security_and_analysis: { secret_scanning: { status: 'disabled' } },
    })
    delete drifted[at('vulnerability-alerts')]
    drifted[rulesAt('main')] = {
      body: rulesFor(baselineRuleset('default-branch.json', 1)),
    }

    for (const piece of [['flags'], ['security'], ['default-branch', 'dev']]) {
      const result = await apply(drifted, ['--dry-run', ...piece])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('Would')
    }
    expect(writes()).toEqual([])
  })

  test('prints its usage for a piece it does not know', async () => {
    const result = await apply(baselineRepo(), ['rulesets'])

    expect(result.code).toBe(2)
    expect(result.stdout + result.stderr).toContain('repo-apply')
    expect(githubRequests(sandbox)).toEqual([])
  })

  test('rejects a repository name that is not one', async () => {
    stubGitHub(sandbox, baselineRepo())

    const result = await sandbox.run([REPO_APPLY, '--repo', 'acme/widgets/../x', 'flags'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('not a GitHub repository name')
    expect(githubRequests(sandbox)).toEqual([])
  })
})
