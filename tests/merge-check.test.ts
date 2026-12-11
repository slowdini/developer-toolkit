import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { parse } from 'graphql'
import { at, githubRequests, REPO, type Routes, rulesAt } from './helpers/github.ts'
import { answerPaths, selectedPaths, sentQuery } from './helpers/graphql.ts'
import {
  type Context,
  check,
  checkRun,
  MERGE_CHECK,
  type MergeCheckReport,
  mergeCheckRoutes,
  mergeCheckSandbox,
  type PullRequestState,
  pullRequestAnswer,
  report,
  setRule,
  statusContext,
} from './helpers/merge-check.ts'
import { HEAD, looks, noSuchPullRequest, OWNER_LOGIN, URL } from './helpers/pull-request.ts'
import type { Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = mergeCheckSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('merge-check', () => {
  describe('how it is called', () => {
    test.each([[['abc']], [['0']], [[]], [['41', '42']], [['--nonsense', '41']]])(
      'refuses %j without asking GitHub',
      async (args) => {
        const result = await sandbox.run([MERGE_CHECK, '--repo', REPO, ...args])

        expect(result.code).toBe(1)
        expect(result.stdout).toBe('')
        expect(result.stderr).toStartWith('merge-check: ')
        expect(sandbox.calls('gh')).toEqual([])
      },
    )

    test('reads as the user, and only reads', async () => {
      const result = await check(sandbox, mergeCheckRoutes())

      expect(result.code).toBe(0)
      const requests = githubRequests(sandbox)
      expect(requests.length).toBeGreaterThan(0)
      for (const request of requests) {
        expect(request.asUser).toBe(true)
        expect(request.hadToken).toBe(false)
        if (request.method !== 'GET')
          expect(`${request.method} ${request.path}`).toBe('POST graphql')
        if (request.path === 'graphql') expect(request.body).not.toContain('mutation')
      }
      expect(sandbox.calls('gh').filter((args) => args[0] === 'pr')).toEqual([])
    })

    test('the query it sends parses and selects every field the test answer gives', async () => {
      const answer = pullRequestAnswer({
        opinionated: [{ state: 'APPROVED', author: { login: 'reviewer' } }],
        threads: [true, false],
        contexts: [
          checkRun('Checks', 'SUCCESS', { id: 1, startedAt: '2026-12-10T10:00:00Z' }),
          statusContext('legacy/ci', 'SUCCESS'),
        ],
      })

      await check(sandbox, mergeCheckRoutes(answer))

      const query = sentQuery(sandbox)
      parse(query)
      const { data } = answer.body as { data: unknown }
      const selected = selectedPaths(query)
      const missing = [...answerPaths(data)].filter((path) => !selected.has(path))
      expect(missing).toEqual([])
    })

    test('says so when the repository has no such pull request', async () => {
      const result = await check(sandbox, {
        ...mergeCheckRoutes(),
        'POST graphql': noSuchPullRequest(),
      })

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('no pull request 41')
    })

    test('refuses a pull request that is no longer open', async () => {
      const result = await check(sandbox, mergeCheckRoutes(pullRequestAnswer({ state: 'MERGED' })))

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('is merged, not open')
    })
  })

  describe('a pull request that needs only an approval', () => {
    test('says it is ready but for the approval, and how to merge it past the rules', async () => {
      const result = report(await check(sandbox, mergeCheckRoutes()))

      expect(result.ready_but_for_approval).toBe(true)
      expect(result.unmet).toEqual([])
      expect(result.unknown).toEqual([])
      expect(result.approval).toEqual({ required: 1, code_owners: false })
      expect(result.other_approvers).toBe(0)
      expect(result.bypass).toBe('always')
      expect(result.bypass_command).toBe(
        `gh pr merge 41 --repo acme/widgets --merge --admin --match-head-commit ${HEAD}`,
      )
      expect(result.base).toBe('dev')
      expect(result.head_oid).toBe(HEAD)
      expect(result.author).toBe(OWNER_LOGIN)
      expect(result.number).toBe(41)
      expect(result.url).toBe(URL)
    })

    test('counts who else could approve it, leaving out its author and bots', async () => {
      const routes = mergeCheckRoutes()
      routes[at('collaborators?permission=push&per_page=100')] = {
        body: [
          { login: OWNER_LOGIN, type: 'User' },
          { login: 'colleague', type: 'User' },
          { login: 'helper[bot]', type: 'Bot' },
        ],
      }

      const result = report(await check(sandbox, routes))

      expect(result.other_approvers).toBe(1)
      expect(result.bypass_command).not.toBeNull()
    })
  })

  describe('required checks', () => {
    test.each<[string, Context[], string]>([
      ['none reported', [], "the required check `Checks` hasn't reported"],
      [
        'it is still running',
        [checkRun('Checks', null)],
        'the required check `Checks` is still running',
      ],
      ['it failed', [checkRun('Checks', 'FAILURE')], 'the required check `Checks` failed'],
      [
        'it passed in another app',
        [checkRun('Checks', 'SUCCESS', { app: 999 })],
        "the required check `Checks` hasn't reported",
      ],
      [
        'a pass was replaced by a failure',
        [checkRun('Checks', 'SUCCESS', { id: 1 }), checkRun('Checks', 'FAILURE', { id: 2 })],
        'the required check `Checks` failed',
      ],
      [
        'a pass was replaced by a failure that started later, with no ids, the failure listed first',
        [
          checkRun('Checks', 'FAILURE', { startedAt: '2026-12-10T10:05:00Z' }),
          checkRun('Checks', 'SUCCESS', { startedAt: '2026-12-10T10:00:00Z' }),
        ],
        'the required check `Checks` failed',
      ],
      [
        'it failed in another workflow of the same name',
        [
          checkRun('Checks', 'SUCCESS', { id: 2, workflow: 'CI' }),
          checkRun('Checks', 'FAILURE', { id: 1, workflow: 'Nightly' }),
        ],
        'the required check `Checks` failed',
      ],
    ])('unmet when %s', async (_, contexts, text) => {
      const result = report(await check(sandbox, mergeCheckRoutes(pullRequestAnswer({ contexts }))))

      expect(result.unmet).toContain(text)
      expect(result.ready_but_for_approval).toBe(false)
      expect(result.bypass_command).toBeNull()
    })

    test.each<[string, Context[]]>([
      [
        'a failure was replaced by a pass',
        [checkRun('Checks', 'FAILURE', { id: 1 }), checkRun('Checks', 'SUCCESS', { id: 2 })],
      ],
      [
        'a failure was replaced by a pass that started later, with no ids, the pass listed first',
        [
          checkRun('Checks', 'SUCCESS', { startedAt: '2026-12-10T10:05:00Z' }),
          checkRun('Checks', 'FAILURE', { startedAt: '2026-12-10T10:00:00Z' }),
        ],
      ],
      ['it was skipped', [checkRun('Checks', 'SKIPPED')]],
      ['it was neutral', [checkRun('Checks', 'NEUTRAL')]],
      [
        "a check that isn't required failed beside it",
        [checkRun('Checks', 'SUCCESS', { id: 1 }), checkRun('Lint', 'FAILURE', { id: 2 })],
      ],
    ])('met when %s', async (_, contexts) => {
      const result = report(await check(sandbox, mergeCheckRoutes(pullRequestAnswer({ contexts }))))

      expect(result.unmet).toEqual([])
      expect(result.ready_but_for_approval).toBe(true)
    })

    test('a required check with no app is met by a status', async () => {
      const passing = mergeCheckRoutes(
        pullRequestAnswer({ contexts: [statusContext('ci/legacy', 'SUCCESS')] }),
      )
      setRule(passing, 'required_status_checks', {
        required_status_checks: [{ context: 'ci/legacy' }],
      })
      expect(report(await check(sandbox, passing)).ready_but_for_approval).toBe(true)

      const pending = mergeCheckRoutes(
        pullRequestAnswer({ contexts: [statusContext('ci/legacy', 'PENDING')] }),
      )
      setRule(pending, 'required_status_checks', {
        required_status_checks: [{ context: 'ci/legacy' }],
      })
      expect(report(await check(sandbox, pending)).unmet).toContain(
        'the required check `ci/legacy` is still running',
      )
    })
  })

  describe('the rest of what a merge needs', () => {
    test.each<[string, Partial<PullRequestState>, string]>([
      ['it is a draft', { isDraft: true }, 'it is a draft'],
      ['it conflicts', { mergeable: 'CONFLICTING' }, 'it conflicts with `dev`'],
      [
        'a writer asked for changes',
        { opinionated: [{ state: 'CHANGES_REQUESTED', author: { login: 'colleague' } }] },
        '`colleague` asked for changes',
      ],
    ])('unmet when %s', async (_, state, text) => {
      const result = report(await check(sandbox, mergeCheckRoutes(pullRequestAnswer(state))))

      expect(result.unmet).toContain(text)
      expect(result.ready_but_for_approval).toBe(false)
      expect(result.bypass_command).toBeNull()
    })

    test('a branch behind a base that has to be up to date', async () => {
      const routes = mergeCheckRoutes()
      setRule(routes, 'required_status_checks', { strict_required_status_checks_policy: true })
      routes[at(`compare/dev...${HEAD}`)] = { body: { behind_by: 2 } }

      const result = report(await check(sandbox, routes))

      expect(result.unmet).toContain('it is behind `dev`, and the rules want it up to date')
      expect(result.bypass_command).toBeNull()
    })

    test("a base that needn't be up to date isn't compared", async () => {
      const result = report(await check(sandbox, mergeCheckRoutes()))

      expect(githubRequests(sandbox).filter((request) => request.path.includes('compare'))).toEqual(
        [],
      )
      expect(result.ready_but_for_approval).toBe(true)
    })

    test('unresolved threads count only where the rules say so', async () => {
      const answer = pullRequestAnswer({ threads: [false, false, true] })
      const ruled = mergeCheckRoutes(answer)
      setRule(ruled, 'pull_request', { required_review_thread_resolution: true })
      expect(report(await check(sandbox, ruled)).unmet).toContain(
        "2 review threads aren't resolved",
      )

      expect(report(await check(sandbox, mergeCheckRoutes(answer))).ready_but_for_approval).toBe(
        true,
      )
    })
  })

  describe("what it can't tell", () => {
    const graphqlRequests = () =>
      githubRequests(sandbox).filter((request) => request.path === 'graphql')

    test('reads again while GitHub works out whether it conflicts', async () => {
      const routes = mergeCheckRoutes(
        looks(pullRequestAnswer({ mergeable: 'UNKNOWN' }), pullRequestAnswer()),
      )

      const result = report(await check(sandbox, routes))

      expect(result.ready_but_for_approval).toBe(true)
      expect(graphqlRequests()).toHaveLength(2)
      expect(sandbox.calls('sleep')).toHaveLength(1)
    })

    test('gives up after three reads', async () => {
      const routes = mergeCheckRoutes(pullRequestAnswer({ mergeable: 'UNKNOWN' }))

      const result = report(await check(sandbox, routes))

      expect(result.unknown).toContain(
        "GitHub hasn't worked out yet whether it conflicts with `dev`",
      )
      expect(graphqlRequests()).toHaveLength(3)
      expect(sandbox.calls('sleep')).toHaveLength(2)
      expect(result.bypass_command).toBeNull()
    })

    test.each<[string, (routes: Routes) => void, string, Partial<MergeCheckReport>]>([
      [
        "the rules can't be read",
        (routes) => {
          routes[rulesAt('dev')] = { status: 500 }
        },
        "the rules of `dev` couldn't be read (HTTP 500)",
        { approval: { required: null, code_owners: null }, bypass: null },
      ],
      [
        "the rules have one it doesn't know",
        (routes) => setRule(routes, 'merge_queue'),
        "the rules of `dev` have a `merge_queue` rule, which merge-check doesn't check",
        {},
      ],
      [
        'the base has classic protection',
        (routes) => {
          routes[at('branches/dev/protection')] = { body: { url: 'x' } }
        },
        "`dev` has classic branch protection, which merge-check doesn't read",
        {},
      ],
      [
        "classic protection can't be read",
        (routes) => {
          routes[at('branches/dev/protection')] = { status: 500 }
        },
        "whether `dev` has classic branch protection couldn't be read (HTTP 500)",
        {},
      ],
      [
        "the collaborators can't be read",
        (routes) => {
          routes[at('collaborators?permission=push&per_page=100')] = { status: 403 }
        },
        "who else could approve it couldn't be read (HTTP 403)",
        { other_approvers: null },
      ],
      [
        "it can't be compared with a base that has to be up to date",
        (routes) => {
          setRule(routes, 'required_status_checks', { strict_required_status_checks_policy: true })
          routes[at(`compare/dev...${HEAD}`)] = { status: 502 }
        },
        "whether it is behind `dev` couldn't be read (HTTP 502)",
        {},
      ],
      [
        "the ruleset can't be read",
        (routes) => {
          routes[at('rulesets/1')] = { status: 500 }
        },
        "whether you may bypass ruleset 1 couldn't be read",
        { bypass: null },
      ],
      [
        'it has more than 100 checks',
        (routes) => {
          routes['POST graphql'] = pullRequestAnswer({ moreChecks: true })
        },
        'it has more than 100 checks, and only the first 100 were read',
        {},
      ],
      [
        'it has more than 100 threads, and the rules want them resolved',
        (routes) => {
          routes['POST graphql'] = pullRequestAnswer({
            threads: Array(100).fill(true),
            threadCount: 150,
          })
          setRule(routes, 'pull_request', { required_review_thread_resolution: true })
        },
        'it has more than 100 review threads, and only the first 100 were read',
        {},
      ],
    ])('unknown when %s', async (_, change, text, also) => {
      const routes = mergeCheckRoutes()
      change(routes)

      const result = report(await check(sandbox, routes))

      expect(result.unknown).toContain(text)
      expect(result).toMatchObject(also)
      expect(result.ready_but_for_approval).toBe(false)
      expect(result.bypass_command).toBeNull()
    })
  })

  describe('the bypass', () => {
    test('gives no command where you may never bypass', async () => {
      const routes = mergeCheckRoutes()
      routes[at('rulesets/1')] = { body: { id: 1, current_user_can_bypass: 'never' } }

      const result = report(await check(sandbox, routes))

      expect(result.bypass).toBe('never')
      expect(result.bypass_command).toBeNull()
      expect(result.ready_but_for_approval).toBe(true)
    })

    test('never wins over always across two rulesets', async () => {
      const routes = mergeCheckRoutes()
      setRule(routes, 'pull_request', { required_approving_review_count: 1 }, 2)
      routes[at('rulesets/2')] = { body: { id: 2, current_user_can_bypass: 'never' } }

      const result = report(await check(sandbox, routes))

      expect(result.bypass).toBe('never')
      expect(result.bypass_command).toBeNull()
    })

    test('pull_requests_only is enough', async () => {
      const routes = mergeCheckRoutes()
      routes[at('rulesets/1')] = { body: { id: 1, current_user_can_bypass: 'pull_requests_only' } }

      const result = report(await check(sandbox, routes))

      expect(result.bypass).toBe('pull_requests_only')
      expect(result.bypass_command).not.toBeNull()
    })

    test('gives no command where no approval is required', async () => {
      const routes = mergeCheckRoutes()
      setRule(routes, 'pull_request', { required_approving_review_count: 0 })

      const result = report(await check(sandbox, routes))

      expect(result.approval.required).toBe(0)
      expect(result.bypass_command).toBeNull()
      expect(result.ready_but_for_approval).toBe(true)
    })

    test.each<[string, string, (routes: Routes) => void]>([
      [
        '--squash',
        'the rule allows only squash',
        (routes) => setRule(routes, 'pull_request', { allowed_merge_methods: ['squash'] }),
      ],
      [
        '--squash',
        'the repository allows no merge commits',
        (routes) => {
          routes['POST graphql'] = pullRequestAnswer({ mergeCommitAllowed: false })
        },
      ],
      [
        '--squash',
        'the history has to be linear',
        (routes) => setRule(routes, 'required_linear_history'),
      ],
      [
        '--rebase',
        'the rule allows only rebase',
        (routes) => setRule(routes, 'pull_request', { allowed_merge_methods: ['rebase'] }),
      ],
    ])('merges with %s when %s', async (flag, _, change) => {
      const routes = mergeCheckRoutes()
      change(routes)

      const result = report(await check(sandbox, routes))

      expect(result.bypass_command).toContain(` ${flag} `)
    })

    test('gives no command when no merge method is left', async () => {
      const routes = mergeCheckRoutes(pullRequestAnswer({ mergeCommitAllowed: false }))
      setRule(routes, 'pull_request', { allowed_merge_methods: ['merge'] })

      const result = report(await check(sandbox, routes))

      expect(result.unknown).toContain(
        'no merge method is left that both the repository and the rules of `dev` allow',
      )
      expect(result.bypass_command).toBeNull()
    })
  })
})
