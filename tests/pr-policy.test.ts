import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT, configDir, initRepo } from './helpers/bot.ts'
import { DEV_SCRIPTS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const PR_POLICY = join(DEV_SCRIPTS, 'pr-policy')
const REMOTE = 'https://github.com/acme/widgets.git'

interface Policy {
  mode: 'you' | 'bot'
  bot_check: string | null
  draft_replies: boolean
  auto_commit: 'never' | 'fixes' | 'all'
  auto_push: 'never' | 'fixes' | 'all'
  post_replies: boolean
  review_bots: boolean
  review_bots_unasked: boolean
  draft: boolean
  watch: 'harness' | 'script' | 'off'
  sync_behind: 'always' | 'approved' | 'never'
  worktree: boolean
  quiet_checks: string[]
  quiet_logins: string[]
  set_in: Record<string, string>
  warnings: string[]
}

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

async function policy(cwd: string): Promise<Policy> {
  const result = await sandbox.run([PR_POLICY], { cwd })
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout)
}

async function git(...args: string[]): Promise<void> {
  const result = await sandbox.run(['git', ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
}

/** The program the bot's `current` link leads to, as bot-setup leaves it. */
function installBotCheck(): string {
  const scripts = join(configDir(sandbox), 'current', 'scripts')
  mkdirSync(scripts, { recursive: true })
  const program = join(scripts, 'github-bot')
  writeFileSync(program, '#!/bin/bash\n')
  chmodSync(program, 0o755)
  return program
}

describe('pr-policy', () => {
  describe('acting as you', () => {
    test('a repository that commits as a person is `you`, with the defaults', async () => {
      const repo = await initRepo(sandbox, REMOTE)

      expect(await policy(repo)).toMatchObject({
        mode: 'you',
        bot_check: null,
        draft_replies: true,
        auto_commit: 'fixes',
        auto_push: 'fixes',
        post_replies: false,
        review_bots: false,
        set_in: {},
        warnings: [],
      })
      expect((await policy(repo)).set_in).toEqual({})
    })

    test('reads each setting from git config, and says where it is set', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.draftReplies', 'false')
      await git('-C', repo, 'config', 'agent-pr.autoCommit', 'all')
      await git('-C', repo, 'config', 'agent-pr.autoPush', 'all')
      await git('-C', repo, 'config', 'agent-pr.postReplies', 'yes')
      await git('-C', repo, 'config', 'agent-pr.reviewBots', 'on')

      const result = await policy(repo)
      expect(result).toMatchObject({
        draft_replies: false,
        auto_commit: 'all',
        auto_push: 'all',
        post_replies: true,
        review_bots: true,
        warnings: [],
      })
      const local = `file:${join('.git', 'config')}`
      expect(result.set_in).toEqual({
        draft_replies: local,
        auto_commit: local,
        auto_push: local,
        post_replies: local,
        review_bots: local,
      })
    })

    test('takes the setting for a folder from an includeIf in the global config', async () => {
      const work = join(sandbox.home, 'work.gitconfig')
      writeFileSync(work, '[agent-pr]\n\tautoPush = never\n')
      await git('config', '--global', `includeIf.gitdir:${sandbox.home}/work/.path`, work)
      const atWork = await initRepo(sandbox, REMOTE, { name: 'work/widgets' })
      const elsewhere = await initRepo(sandbox, REMOTE, { name: 'personal/widgets' })

      const workPolicy = await policy(atWork)
      expect(workPolicy.auto_push).toBe('never')
      expect(workPolicy.set_in).toEqual({ auto_push: `file:${work}` })
      expect((await policy(elsewhere)).auto_push).toBe('fixes')
    })

    test("the repository's own config wins over the global one", async () => {
      await git('config', '--global', 'agent-pr.autoCommit', 'never')
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.autoCommit', 'all')

      expect((await policy(repo)).auto_commit).toBe('all')
    })

    test('reads the values without regard to case', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.autoCommit', 'All')

      expect((await policy(repo)).auto_commit).toBe('all')
    })

    test('pushes go no further than commits, and it says so', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.autoCommit', 'never')
      await git('-C', repo, 'config', 'agent-pr.autoPush', 'all')

      const result = await policy(repo)
      expect(result.auto_commit).toBe('never')
      expect(result.auto_push).toBe('never')
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0]).toContain('agent-pr.autoPush')
    })

    test('a value it cannot read keeps the default, with a warning', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.autoCommit', 'sometimes')
      await git('-C', repo, 'config', 'agent-pr.postReplies', 'maybe')

      const result = await policy(repo)
      expect(result.auto_commit).toBe('fixes')
      expect(result.post_replies).toBe(false)
      expect(result.warnings).toHaveLength(2)
      expect(result.warnings.join('\n')).toContain('agent-pr.autoCommit')
      expect(result.warnings.join('\n')).toContain('agent-pr.postReplies')
    })
  })

  describe('acting as the bot', () => {
    test('a repository that commits as a bot is `bot`, with the bot flow as its defaults', async () => {
      const program = installBotCheck()
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })

      expect(await policy(repo)).toMatchObject({
        mode: 'bot',
        bot_check: `"${program}" check`,
        draft_replies: true,
        auto_commit: 'all',
        auto_push: 'all',
        post_replies: true,
        review_bots: true,
        set_in: {},
        warnings: [],
      })
      expect((await policy(repo)).set_in).toEqual({})
    })

    test('git config overrides the bot flow too', async () => {
      installBotCheck()
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })
      await git('-C', repo, 'config', 'agent-pr.postReplies', 'false')

      expect((await policy(repo)).post_replies).toBe(false)
    })

    test('stops when the repository commits as a bot that is not set up here', async () => {
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })

      const result = await sandbox.run([PR_POLICY], { cwd: repo })
      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toStartWith('pr-policy: ')
      expect(result.stderr).toContain(`${BOT.slug}[bot]`)
      expect(result.stderr).toContain(join(configDir(sandbox), 'current', 'scripts', 'github-bot'))
    })

    test('finds the bot through DTK_CONFIG_DIR when it is set', async () => {
      const elsewhere = join(sandbox.root, 'bot-config')
      const program = join(elsewhere, 'current', 'scripts', 'github-bot')
      mkdirSync(join(elsewhere, 'current', 'scripts'), { recursive: true })
      writeFileSync(program, '#!/bin/bash\n')
      chmodSync(program, 0o755)
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })

      const result = await sandbox.run([PR_POLICY], {
        cwd: repo,
        env: { DTK_CONFIG_DIR: elsewhere },
      })
      expect(result.code).toBe(0)
      expect(JSON.parse(result.stdout).bot_check).toBe(`"${program}" check`)
    })
  })

  describe('drafts', () => {
    test('draft is false until it is set, as you and as the bot', async () => {
      const asYou = await initRepo(sandbox, REMOTE, { name: 'you/widgets' })
      installBotCheck()
      const asBot = await initRepo(sandbox, REMOTE, { name: 'bot/widgets', asBot: true })

      for (const repo of [asYou, asBot]) {
        const result = await policy(repo)
        expect(result.draft).toBe(false)
        expect(result.set_in).not.toHaveProperty('draft')
      }
    })

    test('reads agent-pr.draft, and says where it is set', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.draft', 'true')

      const result = await policy(repo)
      expect(result.draft).toBe(true)
      expect(result.set_in.draft).toStartWith('file:')
    })

    test('a draft value it cannot read stays false, with a warning', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.draft', 'maybe')

      const result = await policy(repo)
      expect(result.draft).toBe(false)
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0]).toContain('agent-pr.draft')
    })

    test("the bot flow doesn't turn drafts on", async () => {
      installBotCheck()
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })

      const result = await policy(repo)
      expect(result.post_replies).toBe(true)
      expect(result.draft).toBe(false)
    })
  })

  describe('the watch', () => {
    test('watch is `harness` until it is set, as you and as the bot', async () => {
      const asYou = await initRepo(sandbox, REMOTE, { name: 'you/widgets' })
      installBotCheck()
      const asBot = await initRepo(sandbox, REMOTE, { name: 'bot/widgets', asBot: true })

      for (const repo of [asYou, asBot]) {
        const result = await policy(repo)
        expect(result.watch).toBe('harness')
        expect(result.set_in).not.toHaveProperty('watch')
      }
    })

    test.each(['harness', 'script', 'off'] as const)(
      'reads agent-pr.watch %s, and says where it is set',
      async (value) => {
        const repo = await initRepo(sandbox, REMOTE)
        await git('-C', repo, 'config', 'agent-pr.watch', value)

        const result = await policy(repo)
        expect(result.watch).toBe(value)
        expect(result.set_in.watch).toBe(`file:${join('.git', 'config')}`)
        expect(result.warnings).toEqual([])
      },
    )

    test('reads the value without regard to case', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.watch', 'Script')

      expect((await policy(repo)).watch).toBe('script')
    })

    test("the repository's own value wins over the global one", async () => {
      await git('config', '--global', 'agent-pr.watch', 'off')
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.watch', 'script')

      expect((await policy(repo)).watch).toBe('script')
    })

    test('a watch value it cannot read stays `harness`, with a warning', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.watch', 'sometimes')

      const result = await policy(repo)
      expect(result.watch).toBe('harness')
      expect(result.set_in).not.toHaveProperty('watch')
      expect(result.warnings).toEqual([
        'agent-pr.watch is "sometimes", which is none of harness, script and off. It stays harness.',
      ])
    })

    test('--help names the setting and what it prints', async () => {
      const result = await sandbox.run([PR_POLICY, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('agent-pr.watch')
      expect(result.stdout).toContain('harness|script|off')
    })
  })

  describe('syncing a branch that is behind', () => {
    test('sync_behind is `always` until it is set, as you and as the bot', async () => {
      const asYou = await initRepo(sandbox, REMOTE, { name: 'you/widgets' })
      installBotCheck()
      const asBot = await initRepo(sandbox, REMOTE, { name: 'bot/widgets', asBot: true })

      for (const repo of [asYou, asBot]) {
        const result = await policy(repo)
        expect(result.sync_behind).toBe('always')
        expect(result.set_in).not.toHaveProperty('sync_behind')
      }
    })

    test.each(['always', 'approved', 'never'] as const)(
      'reads agent-pr.syncBehind %s, and says where it is set',
      async (value) => {
        const repo = await initRepo(sandbox, REMOTE)
        await git('-C', repo, 'config', 'agent-pr.syncBehind', value)

        const result = await policy(repo)
        expect(result.sync_behind).toBe(value)
        expect(result.set_in.sync_behind).toBe(`file:${join('.git', 'config')}`)
        expect(result.warnings).toEqual([])
      },
    )

    test('reads the value without regard to case', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.syncBehind', 'Approved')

      expect((await policy(repo)).sync_behind).toBe('approved')
    })

    test('a value it cannot read stays `always`, with a warning', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.syncBehind', 'sometimes')

      const result = await policy(repo)
      expect(result.sync_behind).toBe('always')
      expect(result.set_in).not.toHaveProperty('sync_behind')
      expect(result.warnings).toEqual([
        'agent-pr.syncBehind is "sometimes", which is none of always, approved and never. It stays always.',
      ])
    })

    test('--help names the setting, its values and what it prints', async () => {
      const result = await sandbox.run([PR_POLICY, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('agent-pr.syncBehind')
      expect(result.stdout).toContain('always|approved|never')
      expect(result.stdout).toContain('sync_behind')
    })
  })

  describe('worktrees', () => {
    test('worktree is false until it is set, as you and as the bot', async () => {
      const asYou = await initRepo(sandbox, REMOTE, { name: 'you/widgets' })
      installBotCheck()
      const asBot = await initRepo(sandbox, REMOTE, { name: 'bot/widgets', asBot: true })

      for (const repo of [asYou, asBot]) {
        const result = await policy(repo)
        expect(result.worktree).toBe(false)
        expect(result.set_in).not.toHaveProperty('worktree')
      }
    })

    test('reads agent-pr.worktree, and says where it is set', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.worktree', 'true')

      const result = await policy(repo)
      expect(result.worktree).toBe(true)
      expect(result.set_in.worktree).toBe(`file:${join('.git', 'config')}`)
      expect(result.warnings).toEqual([])
    })

    test('a worktree value it cannot read stays false, with a warning', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.worktree', 'maybe')

      const result = await policy(repo)
      expect(result.worktree).toBe(false)
      expect(result.set_in).not.toHaveProperty('worktree')
      expect(result.warnings).toEqual([
        'agent-pr.worktree is "maybe", which is neither true nor false. It stays false.',
      ])
    })

    test('--help names the setting and what it prints', async () => {
      const result = await sandbox.run([PR_POLICY, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('agent-pr.worktree')
      expect(result.stdout).toContain('worktree')
    })
  })

  describe('review bots', () => {
    test('a review bot is not trusted as you, and is handled unasked as the bot', async () => {
      const asYou = await initRepo(sandbox, REMOTE, { name: 'you/widgets' })
      installBotCheck()
      const asBot = await initRepo(sandbox, REMOTE, { name: 'bot/widgets', asBot: true })

      const you = await policy(asYou)
      expect(you).toMatchObject({ review_bots: false, review_bots_unasked: false })
      expect(you.set_in.review_bots).toBeUndefined()
      const bot = await policy(asBot)
      expect(bot).toMatchObject({ review_bots: true, review_bots_unasked: true })
      expect(bot.set_in.review_bots).toBeUndefined()
    })

    test('trust acts on a review bot and leaves what goes out to the other settings', async () => {
      installBotCheck()
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })
      await git('-C', repo, 'config', 'agent-pr.reviewBots', 'trust')

      const result = await policy(repo)
      expect(result).toMatchObject({
        review_bots: true,
        review_bots_unasked: false,
        warnings: [],
      })
      expect(result.set_in.review_bots).toStartWith('file:')
    })

    test("all hands a review bot's comments over unasked", async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.reviewBots', 'all')

      expect(await policy(repo)).toMatchObject({ review_bots: true, review_bots_unasked: true })
    })

    test('never turns it off for the bot', async () => {
      installBotCheck()
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })
      await git('-C', repo, 'config', 'agent-pr.reviewBots', 'never')

      expect(await policy(repo)).toMatchObject({ review_bots: false, review_bots_unasked: false })
    })

    test.each(['true', 'yes', 'on', '1'])('%s still means all', async (value) => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.reviewBots', value)

      expect(await policy(repo)).toMatchObject({
        review_bots: true,
        review_bots_unasked: true,
        warnings: [],
      })
    })

    test.each(['false', 'no', 'off', '0'])('%s still means never', async (value) => {
      installBotCheck()
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })
      await git('-C', repo, 'config', 'agent-pr.reviewBots', value)

      expect(await policy(repo)).toMatchObject({
        review_bots: false,
        review_bots_unasked: false,
        warnings: [],
      })
    })

    test('reads the level without regard to case', async () => {
      installBotCheck()
      const repo = await initRepo(sandbox, REMOTE, { asBot: true })
      await git('-C', repo, 'config', 'agent-pr.reviewBots', 'Trust')

      expect(await policy(repo)).toMatchObject({ review_bots: true, review_bots_unasked: false })
    })

    test('a level it cannot read keeps the default, with a warning', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', 'agent-pr.reviewBots', 'sometimes')

      const result = await policy(repo)
      expect(result).toMatchObject({ review_bots: false, review_bots_unasked: false })
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0]).toContain('agent-pr.reviewBots')
      expect(result.warnings[0]).toContain('never, trust, all')
      expect(result.set_in.review_bots).toBeUndefined()
    })
  })

  describe('quiet checks and logins', () => {
    const local = `file:${join('.git', 'config')}`

    test('both are empty until set, as you and as the bot', async () => {
      const asYou = await initRepo(sandbox, REMOTE, { name: 'you/widgets' })
      installBotCheck()
      const asBot = await initRepo(sandbox, REMOTE, { name: 'bot/widgets', asBot: true })

      for (const repo of [asYou, asBot]) {
        const result = await policy(repo)
        expect(result.quiet_checks).toEqual([])
        expect(result.quiet_logins).toEqual([])
        expect(result.set_in).not.toHaveProperty('quiet_checks')
        expect(result.set_in).not.toHaveProperty('quiet_logins')
      }
    })

    test('reads every value of agent-pr.quietCheck, in order', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'e2e tests (chrome)')
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'Deploy preview')

      const result = await policy(repo)
      expect(result.quiet_checks).toEqual(['e2e tests (chrome)', 'Deploy preview'])
      expect(result.set_in.quiet_checks).toBe(local)
      expect(result.warnings).toEqual([])
    })

    test("a repository's values add to the global ones", async () => {
      await git('config', '--global', '--add', 'agent-pr.quietCheck', 'e2e')
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'Deploy preview')

      const result = await policy(repo)
      expect(result.quiet_checks).toEqual(['e2e', 'Deploy preview'])
      const files = (result.set_in.quiet_checks ?? '').split(', ')
      expect(files).toHaveLength(2)
      expect(files[0]).toStartWith('file:')
      expect(files[0]).not.toBe(local)
      expect(files[1]).toBe(local)
    })

    test('a value set twice comes once', async () => {
      await git('config', '--global', '--add', 'agent-pr.quietCheck', 'e2e')
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'lint')
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'e2e')
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'lint')

      const result = await policy(repo)
      expect(result.quiet_checks).toEqual(['e2e', 'lint'])
      expect(result.warnings).toEqual([])
    })

    test('an empty value is left out, with a warning', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', '')
      await git('-C', repo, 'config', '--add', 'agent-pr.quietCheck', 'e2e')

      const result = await policy(repo)
      expect(result.quiet_checks).toEqual(['e2e'])
      expect(result.warnings).toEqual([
        'agent-pr.quietCheck has an empty value, which names no check. It is left out.',
      ])
    })

    test("a quietLogin that isn't a login is left out, with a warning", async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', '--add', 'agent-pr.quietLogin', 'not a login')
      await git('-C', repo, 'config', '--add', 'agent-pr.quietLogin', 'vercel[bot]')

      const result = await policy(repo)
      expect(result.quiet_logins).toEqual(['vercel[bot]'])
      expect(result.warnings).toEqual([
        'agent-pr.quietLogin is "not a login", which isn\'t a GitHub login. It is left out.',
      ])
    })

    test('says where the logins are set', async () => {
      const repo = await initRepo(sandbox, REMOTE)
      await git('-C', repo, 'config', '--add', 'agent-pr.quietLogin', 'Vercel[bot]')

      const result = await policy(repo)
      expect(result.quiet_logins).toEqual(['Vercel[bot]'])
      expect(result.set_in.quiet_logins).toStartWith('file:')
    })
  })

  describe('where it runs', () => {
    test('-C PATH reads the repository at PATH, not the one it runs in', async () => {
      const workspace = await initRepo(sandbox, 'https://github.com/acme/workspace.git', {
        name: 'workspace',
      })
      await git('-C', workspace, 'config', 'agent-pr.syncBehind', 'never')
      const widgets = await initRepo(sandbox, REMOTE, { name: 'widgets' })
      await git('-C', widgets, 'config', 'agent-pr.syncBehind', 'approved')

      const result = await sandbox.run([PR_POLICY, '-C', widgets], { cwd: workspace })
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      const printed: Policy = JSON.parse(result.stdout)
      expect(printed.sync_behind).toBe('approved')
      expect(printed.set_in.sync_behind).toBe(`file:${join('.git', 'config')}`)
    })

    test('-C takes a path relative to where it runs', async () => {
      const widgets = await initRepo(sandbox, REMOTE, { name: 'widgets' })
      await git('-C', widgets, 'config', 'agent-pr.autoPush', 'never')
      await git('-C', widgets, 'config', 'agent-pr.autoCommit', 'never')

      const result = await sandbox.run([PR_POLICY, '-C', 'widgets'], { cwd: sandbox.home })
      expect(result.code).toBe(0)
      expect(JSON.parse(result.stdout).auto_push).toBe('never')
    })

    test('-C decides the mode from the repository at PATH', async () => {
      installBotCheck()
      const workspace = await initRepo(sandbox, REMOTE, { name: 'workspace' })
      const widgets = await initRepo(sandbox, REMOTE, { name: 'widgets', asBot: true })

      const result = await sandbox.run([PR_POLICY, '-C', widgets], { cwd: workspace })
      expect(result.code).toBe(0)
      expect(JSON.parse(result.stdout).mode).toBe('bot')
    })

    test('--help names -C', async () => {
      const result = await sandbox.run([PR_POLICY, '--help'])

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('[-C PATH]')
    })

    test('-C without a path is refused', async () => {
      const result = await sandbox.run([PR_POLICY, '-C'])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe('pr-policy: -C needs a path\n')
    })

    test('-C with a path it cannot change to is refused, and names the path', async () => {
      const missing = join(sandbox.home, 'no-such-folder')

      const result = await sandbox.run([PR_POLICY, '-C', missing])
      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe(`pr-policy: can't change to ${missing}\n`)
    })
  })

  test('refuses an argument', async () => {
    const repo = await initRepo(sandbox, REMOTE)

    const result = await sandbox.run([PR_POLICY, 'extra'], { cwd: repo })
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe('pr-policy: takes -C PATH and nothing else. Got: extra\n')
  })
})
