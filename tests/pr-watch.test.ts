import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { parse } from 'graphql'
import { initRepo } from './helpers/bot.ts'
import { type Answer, githubRequests, REPO, stubGitHub } from './helpers/github.ts'
import { answerPaths, selectedPaths, sentQuery } from './helpers/graphql.ts'
import {
  approvedState,
  atOnce,
  baseRun,
  comparison,
  PR_WATCH,
  report,
  requested,
  watch,
  watchSandbox,
} from './helpers/pr-watch.ts'
import {
  at,
  BASE,
  botReview,
  check,
  comment,
  HEAD,
  looks,
  NUMBER,
  noSuchPullRequest,
  OWNER_LOGIN,
  pullRequest,
  repeated,
  review,
  run,
  status,
  URL,
} from './helpers/pull-request.ts'
import type { Sandbox } from './helpers/sandbox.ts'

const REMOTE = 'https://github.com/acme/widgets.git'

async function git(...args: string[]): Promise<void> {
  const result = await sandbox.run(['git', ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
}

const UNREACHABLE: Answer = { status: 502 }

let sandbox: Sandbox

beforeEach(() => {
  sandbox = watchSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('pr-watch', () => {
  describe('how it is called', () => {
    test.each([
      [['abc']],
      [['0']],
      [[]],
      [['41', '42']],
      [['--interval', 'soon', '41']],
      [['--timeout', '-1', '41']],
      [['--after', 'yesterday', '41']],
      [['--ignore', 'approved', '41']],
      [['--nonsense', '41']],
      [['--once', '--timeout', '5', '41']],
      [['--timeout', '5', '--once', '41']],
    ])('refuses %j without asking GitHub', async (args) => {
      const result = await sandbox.run([PR_WATCH, '--repo', REPO, ...args])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toStartWith('pr-watch: ')
      expect(sandbox.calls('gh')).toEqual([])
    })

    test.each([[['--quiet-check']], [['--quiet-check', '', '41']]])(
      'refuses %j, which names no check',
      async (args) => {
        const result = await sandbox.run([PR_WATCH, '--repo', REPO, ...args])

        expect(result.code).toBe(1)
        expect(result.stdout).toBe('')
        expect(result.stderr).toBe(
          'pr-watch: --quiet-check takes the name of a check. Got nothing.\n',
        )
        expect(sandbox.calls('gh')).toEqual([])
      },
    )

    test('refuses a --quiet-login that is not a login', async () => {
      const result = await sandbox.run([
        PR_WATCH,
        '--repo',
        REPO,
        '--quiet-login',
        'not a login',
        '41',
      ])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toStartWith('pr-watch: ')
      expect(result.stderr).toContain('GitHub login')
      expect(result.stderr).toContain('not a login')
      expect(sandbox.calls('gh')).toEqual([])
    })

    test('--help names the options for quiet checks and logins', async () => {
      const result = await sandbox.run([PR_WATCH, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('--quiet-check NAME')
      expect(result.stdout).toContain('--quiet-login LOGIN')
    })

    test('refuses an --on that names no event it knows, and says what it takes', async () => {
      const result = await sandbox.run([PR_WATCH, '--repo', REPO, '--on', 'nothing', '41'])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe('pr-watch: --on takes checks-passed. Got: nothing\n')
      expect(sandbox.calls('gh')).toEqual([])
    })

    test('refuses an --on without a value', async () => {
      const result = await sandbox.run([PR_WATCH, '--repo', REPO, '41', '--on'])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe('pr-watch: --on needs a value\n')
      expect(sandbox.calls('gh')).toEqual([])
    })

    test('--help names --on and the event it asks for', async () => {
      const result = await sandbox.run([PR_WATCH, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('--on EVENT')
      expect(result.stdout).toContain('checks-passed')
      expect(result.stdout).toContain('behind_by')
    })

    test('--help names agent-pr.syncBehind and what it can hold back', async () => {
      const result = await sandbox.run([PR_WATCH, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('agent-pr.syncBehind')
      expect(result.stdout).toContain('always (the default), approved or never')
    })

    test('--help names -C', async () => {
      const result = await sandbox.run([PR_WATCH, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('[-C PATH]')
    })

    test.each([[['-C']], [['41', '-C']]])('refuses %j, which names no path', async (args) => {
      const result = await sandbox.run([PR_WATCH, '--repo', REPO, ...args])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe('pr-watch: -C needs a path\n')
      expect(sandbox.calls('gh')).toEqual([])
    })

    test('refuses a -C path it cannot change to, and names it', async () => {
      const missing = join(sandbox.home, 'no-such-folder')

      const result = await sandbox.run([PR_WATCH, '--repo', REPO, '-C', missing, '41'])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe(`pr-watch: can't change to ${missing}\n`)
      expect(sandbox.calls('gh')).toEqual([])
    })

    test('refuses --once together with --timeout, and says why', async () => {
      const result = await sandbox.run([PR_WATCH, '--repo', REPO, '--once', '--timeout', '5', '41'])

      expect(result.code).toBe(1)
      expect(result.stderr).toBe('pr-watch: --once looks one time, so it takes no --timeout.\n')
      expect(sandbox.calls('gh')).toEqual([])
    })

    test('--help names --once and the event it adds', async () => {
      const result = await sandbox.run([PR_WATCH, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('[--once]')
      expect(result.stdout).toContain('waiting')
    })

    test('reads as the user, with one query for the pull request', async () => {
      await watch(sandbox, pullRequest({ state: 'MERGED' }))

      const requests = githubRequests(sandbox)
      expect(requests).toHaveLength(1)
      expect(requests[0]?.asUser).toBe(true)
      expect(requests[0]?.hadToken).toBe(false)
      expect(`${requests[0]?.method} ${requests[0]?.path}`).toBe('POST graphql')
      const body = requests[0]?.body ?? ''
      expect(body).toContain('owner=acme\n')
      expect(body).toContain('name=widgets\n')
      expect(body).toContain(`number=${NUMBER}\n`)
      expect(body).toContain('query=')
      expect(body).not.toContain('mutation')
    })

    test('the query it sends parses and selects every field the test answer gives', async () => {
      const answer = pullRequest({
        reviews: [review('APPROVED', 5), botReview('COMMENTED', 6)],
        comments: [comment(7)],
        checks: [
          check('Checks', 'SUCCESS', true),
          status('legacy/ci', 'SUCCESS'),
          { ...run('Build', 'SUCCESS', false, { id: 7 }), startedAt: at(1) },
        ],
        baseChecks: [baseRun('Checks', 'FAILURE')],
        autoMerge: true,
      })

      await watch(sandbox, answer, '--timeout', '0')

      const query = sentQuery(sandbox)
      parse(query)
      const { data } = answer.body as { data: unknown }
      const selected = selectedPaths(query)
      const missing = [...answerPaths(data)].filter((path) => !selected.has(path))
      expect(missing).toEqual([])
    })

    test("keeps a GH_TOKEN that is the user's own sign-in", async () => {
      stubGitHub(sandbox, { 'POST graphql': pullRequest({ state: 'MERGED' }) })
      await sandbox.run([PR_WATCH, '--repo', REPO, String(NUMBER)], {
        env: { GH_TOKEN: 'github_pat_the-users-token' },
      })

      expect(githubRequests(sandbox)[0]?.hadToken).toBe(true)
    })

    test("drops a GH_TOKEN that is a GitHub App's installation token", async () => {
      stubGitHub(sandbox, { 'POST graphql': pullRequest({ state: 'MERGED' }) })
      await sandbox.run([PR_WATCH, '--repo', REPO, String(NUMBER)], {
        env: { GH_TOKEN: 'ghs_the-bots-token' },
      })

      expect(githubRequests(sandbox)[0]?.hadToken).toBe(false)
    })

    test('hands the owner and the name over as text, and the number as a number', async () => {
      await watch(sandbox, pullRequest({ state: 'MERGED' }))

      const args = sandbox.calls('gh')[0] ?? []
      const flagOf = (field: string) => args[args.indexOf(field) - 1]
      expect(flagOf('owner=acme')).toBe('-f')
      expect(flagOf('name=widgets')).toBe('-f')
      expect(flagOf(`number=${NUMBER}`)).toBe('-F')
    })

    test('says so when the repository has no such pull request', async () => {
      const result = await watch(sandbox, noSuchPullRequest())

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain(`no pull request ${NUMBER}`)
    })

    test("gives up at once when the first look can't read GitHub", async () => {
      const result = await watch(sandbox, UNREACHABLE)

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toStartWith('pr-watch: ')
      expect(githubRequests(sandbox)).toHaveLength(1)
    })
  })

  describe('what it prints', () => {
    test('one object that describes the pull request', async () => {
      const result = await watch(
        sandbox,
        pullRequest({
          ...requested,
          reviews: [review('CHANGES_REQUESTED', 5)],
          checks: [
            check('Checks', 'FAILURE', true),
            check('Lint', null),
            status('deploy', 'SUCCESS'),
          ],
          rollup: 'FAILURE',
        }),
      )

      expect(report(result)).toEqual({
        event: 'changes-requested',
        number: NUMBER,
        url: URL,
        head_oid: HEAD,
        is_draft: false,
        review_decision: 'CHANGES_REQUESTED',
        merge_state: 'BLOCKED',
        auto_merge: true,
        behind_by: null,
        comments_through: at(5),
        review: { author: OWNER_LOGIN, submitted_at: at(5) },
        comments: [{ author: OWNER_LOGIN, is_bot: false, at: at(5) }],
        checks: {
          failed: [{ name: 'Checks', conclusion: 'FAILURE', required: true }],
          pending: ['Lint'],
        },
        base: { oid: BASE, failed: [], pending: [] },
      })
    })

    test('says when auto-merge is off and when the pull request is a draft', async () => {
      const result = report(
        await watch(sandbox, pullRequest({ autoMerge: false, isDraft: true }), '--timeout', '0'),
      )

      expect(result.auto_merge).toBe(false)
      expect(result.is_draft).toBe(true)
      expect(result.review).toBeNull()
      expect(result.comments_through).toBeNull()
    })
  })

  describe('the loop', () => {
    test('waits --interval seconds between looks', async () => {
      const waiting = pullRequest()
      const merged = pullRequest({ state: 'MERGED' })

      const result = await watch(sandbox, repeated(waiting, 2, merged), '--interval', '7')

      expect(report(result).event).toBe('merged')
      expect(githubRequests(sandbox)).toHaveLength(3)
      expect(sandbox.calls('sleep')).toEqual([['7'], ['7']])
    })

    test('waits a minute between looks unless told otherwise', async () => {
      await watch(sandbox, looks(pullRequest(), pullRequest({ state: 'MERGED' })))

      expect(sandbox.calls('sleep')).toEqual([['60']])
    })

    test('--timeout 0 looks once and prints `timeout` when nothing needs doing', async () => {
      const result = report(await watch(sandbox, pullRequest(), '--timeout', '0'))

      expect(result.event).toBe('timeout')
      expect(result.url).toBe(URL)
      expect(githubRequests(sandbox)).toHaveLength(1)
      expect(sandbox.calls('sleep')).toEqual([])
    })

    test('--once looks once and prints `waiting` when nothing needs doing', async () => {
      const result = report(await watch(sandbox, pullRequest(), '--once'))

      expect(result.event).toBe('waiting')
      expect(result.url).toBe(URL)
      expect(githubRequests(sandbox)).toHaveLength(1)
      expect(sandbox.calls('sleep')).toEqual([])
    })

    test('--once prints the event that holds', async () => {
      const result = report(await watch(sandbox, pullRequest({ state: 'MERGED' }), '--once'))

      expect(result.event).toBe('merged')
    })

    test('--once prints an approval at the first look, without waiting for a merge', async () => {
      const result = report(await watch(sandbox, pullRequest(approvedState), '--once'))

      expect(result.event).toBe('approved')
      expect(githubRequests(sandbox)).toHaveLength(1)
      expect(sandbox.calls('sleep')).toEqual([])
    })

    test('an event beats the timeout', async () => {
      expect(await atOnce(sandbox, pullRequest({ state: 'MERGED' }))).toBe('merged')
    })

    test('looks again after a look that failed', async () => {
      const merged = pullRequest({ state: 'MERGED' })

      const result = await watch(sandbox, looks(pullRequest(), repeated(UNREACHABLE, 4, merged)))

      expect(report(result).event).toBe('merged')
      expect(githubRequests(sandbox)).toHaveLength(6)
    })

    test('gives up after five failed looks in a row', async () => {
      const result = await watch(sandbox, looks(pullRequest(), UNREACHABLE))

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('5 times in a row')
      expect(githubRequests(sandbox)).toHaveLength(6)
    })

    test("an answer that isn't a pull request counts as a failed look", async () => {
      const result = await watch(sandbox, looks(pullRequest(), { text: 'not json' }))

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(githubRequests(sandbox)).toHaveLength(6)
    })

    test('--ignore leaves an event out, and the ones after it still count', async () => {
      const failing = pullRequest({
        ...approvedState,
        checks: [check('Checks', 'FAILURE', true)],
        rollup: 'FAILURE',
      })

      const result = report(await watch(sandbox, failing, '--ignore', 'checks-failed'))
      expect(result.event).toBe('approved')
      expect(result.checks.failed).toHaveLength(1)
    })

    test('--ignore takes commented', async () => {
      const commented = pullRequest({ comments: [comment(6, 'colleague')] })

      expect(await atOnce(sandbox, commented)).toBe('commented')
      expect(await atOnce(sandbox, commented, '--ignore', 'commented')).toBe('timeout')
    })

    test('--ignore can be given more than once', async () => {
      const stuck = pullRequest({
        ...requested,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        reviews: [review('CHANGES_REQUESTED', 5)],
      })

      expect(await atOnce(sandbox, stuck, '--ignore', 'changes-requested')).toBe('conflict')
      expect(
        await atOnce(sandbox, stuck, '--ignore', 'changes-requested', '--ignore', 'conflict'),
      ).toBe('timeout')
    })
  })

  describe('the quiet checks and logins in git config', () => {
    const failing = (...names: string[]) =>
      pullRequest({
        checks: [check('Checks', 'SUCCESS', true), ...names.map((name) => check(name, 'FAILURE'))],
        rollup: 'FAILURE',
      })
    const quietFailure = (name: string) => ({
      name,
      conclusion: 'FAILURE',
      required: false,
      quiet: true,
    })

    test('a check named in agent-pr.quietCheck is quiet, with no option', async () => {
      await git('config', '--global', '--add', 'agent-pr.quietCheck', 'e2e tests (chrome)')

      const result = report(await watch(sandbox, failing('e2e tests (chrome)'), '--once'))

      expect(result.event).toBe('waiting')
      expect(result.checks.failed).toEqual([quietFailure('e2e tests (chrome)')])
    })

    test('a login named in agent-pr.quietLogin is quiet, with no option', async () => {
      await git('config', '--global', '--add', 'agent-pr.quietLogin', 'vercel[bot]')
      const commented = pullRequest({
        comments: [{ createdAt: at(6), author: { login: 'vercel', __typename: 'Bot' } }],
      })

      expect(report(await watch(sandbox, commented, '--once')).event).toBe('waiting')
    })

    test('--quiet-check adds to what git config names', async () => {
      await git('config', '--global', '--add', 'agent-pr.quietCheck', 'e2e')

      const result = report(
        await watch(sandbox, failing('e2e', 'lint'), '--once', '--quiet-check', 'lint'),
      )

      expect(result.event).toBe('waiting')
      expect(result.checks.failed).toEqual([quietFailure('e2e'), quietFailure('lint')])
    })

    test('reads the config of the repository it runs in, on top of the global one', async () => {
      await git('config', '--global', '--add', 'agent-pr.quietCheck', 'e2e')
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'Deploy preview')
      stubGitHub(sandbox, { 'POST graphql': failing('e2e', 'Deploy preview') })

      const result = report(await sandbox.run([PR_WATCH, '--once', String(NUMBER)], { cwd: repo }))

      expect(result.event).toBe('waiting')
      expect(result.checks.failed).toEqual([quietFailure('e2e'), quietFailure('Deploy preview')])
    })

    describe('-C PATH', () => {
      /** A workspace that holds the clone, and the clone, each with its own remote. */
      async function clones() {
        const workspace = await initRepo(sandbox, 'https://github.com/acme/workspace.git', {
          name: 'workspace',
        })
        const widgets = await initRepo(sandbox, REMOTE, { name: 'widgets' })
        return { workspace, widgets }
      }

      test('reads the repository and the quiet checks at PATH, not where it runs', async () => {
        const { workspace, widgets } = await clones()
        await git('-C', workspace, 'config', '--add', 'agent-pr.quietCheck', 'Workspace only')
        await git('-C', widgets, 'config', '--add', 'agent-pr.quietCheck', 'Deploy preview')
        stubGitHub(sandbox, { 'POST graphql': failing('Deploy preview', 'Workspace only') })

        const result = report(
          await sandbox.run([PR_WATCH, '-C', widgets, '--once', String(NUMBER)], {
            cwd: workspace,
          }),
        )

        expect(result.event).toBe('checks-failed')
        expect(result.checks.failed).toEqual([
          quietFailure('Deploy preview'),
          { name: 'Workspace only', conclusion: 'FAILURE', required: false },
        ])
        expect(githubRequests(sandbox)[0]?.body).toContain('name=widgets\n')
      })

      test('reads agent-pr.syncBehind at PATH', async () => {
        const { workspace, widgets } = await clones()
        await git('-C', widgets, 'config', 'agent-pr.syncBehind', 'never')
        stubGitHub(sandbox, {
          ...comparison(2),
          'POST graphql': pullRequest({ mergeStateStatus: 'BEHIND' }),
        })

        const result = report(
          await sandbox.run([PR_WATCH, '-C', widgets, '--once', String(NUMBER)], {
            cwd: workspace,
          }),
        )

        expect(result.event).toBe('waiting')
        expect(result.behind_by).toBeNull()
      })

      test('takes a path relative to where it runs', async () => {
        await clones()
        stubGitHub(sandbox, { 'POST graphql': pullRequest({ state: 'MERGED' }) })

        const result = report(
          await sandbox.run([PR_WATCH, '-C', 'widgets', String(NUMBER)], { cwd: sandbox.home }),
        )

        expect(result.event).toBe('merged')
        expect(githubRequests(sandbox)[0]?.body).toContain('name=widgets\n')
      })
    })

    test("leaves out a quietLogin that isn't a login, says so, and still reads", async () => {
      await git('config', '--global', '--add', 'agent-pr.quietLogin', 'not a login')

      const result = await watch(sandbox, pullRequest(), '--once')

      expect(result.code).toBe(0)
      expect(result.stderr).toBe(
        'pr-watch: agent-pr.quietLogin is "not a login", which isn\'t a GitHub login. It is left out.\n',
      )
      expect(JSON.parse(result.stdout).event).toBe('waiting')
    })
  })
})
