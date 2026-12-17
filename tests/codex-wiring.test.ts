import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { BOT, configDir, initRepo, setUpBot, stubGitHubApi } from './helpers/bot.ts'
import {
  antigravityEnvPath,
  backups,
  botSetup,
  CONFIGURE,
  gitconfigPath,
  settingsPath,
  shimPath,
  wiringEnv,
  zshenvPath,
} from './helpers/bot-setup.ts'
import { BOT_PLUGIN, BOT_SCRIPTS, DEV_SCRIPTS, MAINTAINER_TOOLS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const codex = { CODEX_THREAD_ID: 'thread' }
const policy = join(DEV_SCRIPTS, 'pr-policy')
const check = join(BOT_SCRIPTS, 'github-bot')
const remote = 'https://github.com/acme/widgets.git'
let sandbox: Sandbox
let envFile: string
let repo: string

beforeEach(async () => {
  sandbox = createSandbox()
  envFile = join(configDir(sandbox), 'codex.env')
  setUpBot(sandbox)
  const result = await botSetup(sandbox, [...CONFIGURE, '--bot-user-id', BOT.userId])
  expect(result.code).toBe(0)
  repo = await initRepo(sandbox, remote)
  sandbox.stub('gh', 'if [ "$GH_TOKEN" = "ghs_testtoken" ]; then echo bot; else echo user; fi')
})

afterEach(() => sandbox.cleanup())

function session(script: string, env: Record<string, string> = codex, cwd = repo) {
  return sandbox.run(['bash', '-c', `. "${zshenvPath(sandbox)}" && ${script}`], { cwd, env })
}

async function wire() {
  const result = await botSetup(sandbox, ['wire', '--harness', 'codex'])
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
}

async function status() {
  const result = await botSetup(sandbox, ['status'], codex)
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout)
}

test('Codex sees a prior Claude-only install as unwired until explicitly enabled', async () => {
  await botSetup(sandbox, ['wire', '--harness', 'claude'], codex)
  const initial = await status()
  expect(initial.wiring).toMatchObject({
    harness: 'codex',
    profile: null,
    owners_missing: ['acme'],
  })
  expect(existsSync(envFile)).toBe(false)
  expect(JSON.parse((await sandbox.run([policy], { cwd: repo, env: codex })).stdout).mode).toBe(
    'you',
  )
  expect((await botSetup(sandbox, ['wire'], codex)).stdout).toContain('new Codex session')
  const wired = await status()
  expect(wired.wiring).toMatchObject({
    harness: 'codex',
    profile: zshenvPath(sandbox),
    env_file: envFile,
    owners_missing: [],
    owners_wired: ['acme'],
  })
  await botSetup(sandbox, ['configure', '--owner', 'second-org'])
  expect((await status()).wiring.owners_missing).toEqual(['second-org'])
  writeFileSync(envFile, 'export GIT_CONFIG_COUNT=1\n')
  expect((await status()).wiring.owners_wired).toEqual([])
  await wire()
  expect((await status()).wiring.owners_missing).toEqual([])
})

test('explicit selection takes priority, with an independent profile line for each harness', async () => {
  writeFileSync(zshenvPath(sandbox), 'export OTHER_TOOL=1\n')
  expect((await botSetup(sandbox, ['wire', '--harness', 'all'])).code).toBe(0)
  const originals = backups(sandbox.home, '.zshenv').map((name) =>
    readFileSync(join(sandbox.home, name), 'utf8'),
  )
  expect(originals).toContain('export OTHER_TOOL=1\n')
  const profile = readFileSync(zshenvPath(sandbox), 'utf8')
  expect(profile).toContain('ANTIGRAVITY_AGENT')
  expect(profile).toContain('CODEX_THREAD_ID')
  await wire()
  expect(readFileSync(zshenvPath(sandbox), 'utf8')).toBe(profile)
  const claude = readFileSync(settingsPath(sandbox), 'utf8')
  const other = await botSetup(sandbox, ['status', '--harness', 'antigravity'], codex)
  expect(JSON.parse(other.stdout).wiring.harness).toBe('antigravity')
  expect((await botSetup(sandbox, ['unwire'], codex)).code).toBe(0)
  expect(existsSync(envFile)).toBe(false)
  expect(existsSync(antigravityEnvPath(sandbox))).toBe(true)
  expect(readFileSync(settingsPath(sandbox), 'utf8')).toBe(claude)
  expect(readFileSync(zshenvPath(sandbox), 'utf8')).not.toContain('CODEX_THREAD_ID')
  await wire()
  expect((await botSetup(sandbox, ['unwire', '--harness', 'all'])).code).toBe(0)
  expect(readFileSync(zshenvPath(sandbox), 'utf8')).toBe('export OTHER_TOOL=1\n')
  expect(existsSync(envFile)).toBe(false)
})

test('uses zsh by default, honors ZDOTDIR, rejects an unsupported shell', async () => {
  const unsupported = await botSetup(sandbox, ['wire'], { ...codex, SHELL: '/bin/bash' })
  expect(unsupported.code).toBe(1)
  expect(unsupported.stderr).toContain('zsh')
  const env = { ...codex, ZDOTDIR: join(sandbox.home, 'my dotfiles') }
  expect((await botSetup(sandbox, ['wire'], env)).code).toBe(0)
  expect(JSON.parse((await botSetup(sandbox, ['status'], env)).stdout).wiring.profile).toBe(
    join(env.ZDOTDIR, '.zshenv'),
  )
  expect(existsSync(settingsPath(sandbox))).toBe(false)
})

test('keeps inherited Git entries and applies both owners exactly once across nested shells', async () => {
  await botSetup(sandbox, ['configure', '--owner', 'second-org'])
  await wire()
  const other = await initRepo(sandbox, 'https://github.com/second-org/widget.git', {
    name: 'another',
  })
  const env = {
    ...codex,
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'example.keep',
    GIT_CONFIG_VALUE_0: 'original',
    GIT_CONFIG_KEY_1: 'credential.https://example.com.helper',
    GIT_CONFIG_VALUE_1: '',
  }
  const result = await session(
    `bash -c '. "${zshenvPath(sandbox)}"; echo "$GIT_CONFIG_COUNT"; git config example.keep; git config user.email; command -v gh; gh pr list; DTK_GH_AS_USER=1 gh repo view'`,
    env,
    other,
  )
  expect(result.stderr).toBe('')
  expect(result.stdout).toBe(`4\noriginal\n${BOT.email}\n${shimPath(sandbox)}\nbot\nuser\n`)
  const identity = await session(`"${policy}"`, env)
  expect(JSON.parse(identity.stdout).mode).toBe('bot')
  const checked = await session(`"${check}" check`, env)
  expect(checked.code).toBe(0)
  expect(checked.stdout).toContain('Token:     ok')
  expect(checked.stdout).toContain('through the shim')
  const credential = await session(
    "printf 'protocol=https\\nhost=github.com\\npath=acme/widgets.git\\n\\n' | git credential fill",
    env,
  )
  expect(credential.stdout).toContain('username=x-access-token')
  expect(credential.stdout).toContain(`password=${BOT.token}`)
})

test.skipIf(!existsSync('/bin/zsh') && !existsSync('/usr/bin/zsh'))(
  'fresh zsh commands use the bot after snapshot replay and in a plain shell',
  async () => {
    await wire()
    for (const script of [
      'git config user.email; gh pr list',
      'export PATH="$ORIGINAL_PATH" GIT_CONFIG_COUNT=0; exec zsh -c "git config user.email; gh pr list"',
    ]) {
      const result = await sandbox.run(['zsh', '-c', script], {
        cwd: repo,
        env: { ...codex, ZDOTDIR: sandbox.home, ORIGINAL_PATH: `${sandbox.bin}:/usr/bin:/bin` },
      })
      expect(result.stderr).toBe('')
      expect(result.stdout).toBe(`${BOT.email}\nbot\n`)
    }
  },
)

test('login startup restores the shim after the system profile has reordered PATH', async () => {
  const login = join(sandbox.home, '.zlogin')
  writeFileSync(login, 'export KEEP_ME=1\n')
  await wire()
  const result = await session(
    `export PATH="${sandbox.bin}:$PATH"; . "${login}"; command -v gh; echo "$GIT_CONFIG_COUNT"`,
  )
  expect(result.stdout).toBe(`${shimPath(sandbox)}\n1\n`)
  writeFileSync(login, 'export KEEP_ME=1\n')
  expect((await status()).wiring.profile).toBeNull()
  await wire()
  expect((await botSetup(sandbox, ['unwire'], codex)).code).toBe(0)
  expect(readFileSync(login, 'utf8')).toBe('export KEEP_ME=1\n')
})

test('leaves other owners and non-Codex terminals alone', async () => {
  await wire()
  const other = await initRepo(sandbox, 'https://github.com/elsewhere/widgets.git', {
    name: 'other',
  })
  const script = 'git config user.email; gh pr list'
  expect((await session(script, {}, repo)).stdout).toBe('human@example.com\nuser\n')
  expect((await session(script, codex, other)).stdout).toBe('human@example.com\nuser\n')
  expect((await session(script, { ...codex, CLAUDECODE: '1' })).stdout).toBe(
    'human@example.com\nuser\n',
  )
  expect((await session(script, { ...codex, ANTIGRAVITY_AGENT: '1' })).stdout).toBe(
    'human@example.com\nuser\n',
  )
})

test('when Codex skips the profile, stops PR and cleanup commands before acting as the user', async () => {
  await wire()
  for (const command of [
    [policy],
    [join(DEV_SCRIPTS, 'branch-cleanup'), 'delete', '--remote', 'feature'],
  ]) {
    const result = await sandbox.run(command, { cwd: repo, env: codex })
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('Codex')
  }
  const result = await sandbox.run([check, 'check'], { cwd: repo, env: codex })
  expect(result.stdout + result.stderr).toContain('bot-setup wire --harness codex')
  expect(sandbox.calls('gh')).toHaveLength(0)
  unlinkSync(envFile)
  expect((await sandbox.run([policy], { cwd: repo, env: codex })).code).not.toBe(0)
})

test('rejects a missing shim, a missing credential helper, or a different push URL', async () => {
  await wire()
  const noShim = await sandbox.run([policy], {
    cwd: repo,
    env: { ...codex, ...wiringEnv(sandbox, 'acme') },
  })
  expect(noShim.code).not.toBe(0)
  expect(noShim.stderr).toContain('gh')
  await sandbox.run(
    ['git', 'remote', 'set-url', '--push', 'origin', 'git@github.com:acme/widgets.git'],
    { cwd: repo },
  )
  expect((await session(`"${policy}"`)).code).not.toBe(0)
  await sandbox.run(['git', 'remote', 'set-url', '--push', 'origin', remote], { cwd: repo })
  writeFileSync(gitconfigPath(sandbox), `[user]\n name = test-bot[bot]\n email = ${BOT.email}\n`)
  expect((await session(`"${policy}"`)).code).not.toBe(0)
  expect((await session('gh pr list')).code).not.toBe(0)
  expect(sandbox.calls('gh')).toHaveLength(0)
})

test('a corrupted Git environment cannot make a configured repository look personal', async () => {
  await wire()
  const result = await sandbox.run([policy], {
    cwd: repo,
    env: { ...codex, GIT_CONFIG_COUNT: '1' },
  })
  expect(result.code).not.toBe(0)
  expect(result.stderr).toContain('Codex')
})

test('does not accept a partial helper chain that could consult personal credentials first', async () => {
  await wire()
  const file = gitconfigPath(sandbox)
  writeFileSync(file, readFileSync(file, 'utf8').replace('\thelper =\n', '\thelper = personal\n'))
  const result = await session(`"${policy}"`)
  expect(result.code).not.toBe(0)
  expect(result.stderr).toContain('credential')
})

test('Codex needs both startup files and refuses a single profile override before editing', async () => {
  const result = await botSetup(sandbox, [
    'wire',
    '--harness',
    'codex',
    '--profile',
    zshenvPath(sandbox),
  ])
  expect(result.code).not.toBe(0)
  expect(result.stderr).toContain('ZDOTDIR')
  expect(existsSync(envFile)).toBe(false)
})

test('fails closed when the bot key or installation is missing', async () => {
  await wire()
  stubGitHubApi(sandbox, { installed: false })
  expect((await session('gh pr list')).code).not.toBe(0)
  sandbox.stub('security', 'exit 44')
  expect((await session('gh pr list')).code).not.toBe(0)
  expect(sandbox.calls('gh')).toHaveLength(0)
})

test('the Codex hook leaves an existing install alone until the user opts in', async () => {
  const link = join(configDir(sandbox), 'current')
  const result = await sandbox.run(
    [join(BOT_PLUGIN, 'hooks/session-start'), '--harness', 'codex'],
    {
      env: { PLUGIN_ROOT: sandbox.home },
      stdin: JSON.stringify({ cwd: repo }),
    },
  )
  expect(result.stdout).toBe('')
  expect(readlinkSync(link)).toBe(BOT_PLUGIN)
})

test('the configured folder survives a new command shell without setup-time environment variables', async () => {
  const custom = { DTK_CONFIG_DIR: join(sandbox.home, 'Bot Settings') }
  expect((await botSetup(sandbox, [...CONFIGURE, '--bot-user-id', BOT.userId], custom)).code).toBe(
    0,
  )
  expect((await botSetup(sandbox, ['wire', '--harness', 'codex'], custom)).code).toBe(0)
  const result = await session(`"${policy}"`)
  expect(result.code).toBe(0)
  expect(JSON.parse(result.stdout).bot_check).toContain(custom.DTK_CONFIG_DIR)
})

test('a Codex hook uses its own root, emits context without promising identity, and needs no credentials', async () => {
  await wire()
  unlinkSync(join(configDir(sandbox), 'current'))
  const opts = {
    env: { PLUGIN_ROOT: BOT_PLUGIN, CLAUDE_PLUGIN_ROOT: sandbox.home },
    stdin: JSON.stringify({ cwd: repo }),
  }
  const result = await sandbox.run(
    [join(BOT_PLUGIN, 'hooks/session-start'), '--harness', 'codex'],
    opts,
  )
  expect(result.code).toBe(0)
  expect(readlinkSync(join(configDir(sandbox), 'current'))).toBe(BOT_PLUGIN)
  const output = JSON.parse(result.stdout).hookSpecificOutput
  expect(output.hookEventName).toBe('SessionStart')
  expect(output.additionalContext).toContain('dtk-dev-tools:open-pr')
  expect(output.additionalContext).toContain('github-bot check')
  expect(sandbox.calls('security')).toHaveLength(0)
  expect(sandbox.calls('curl')).toHaveLength(0)
  mkdirSync(join(repo, '.github'))
  writeFileSync(join(repo, '.github/developer-toolkit.json'), '{"upgrades_reviewed":[]}')
  const upgrades = await sandbox.run(
    [join(MAINTAINER_TOOLS, 'hooks/session-start'), '--harness', 'codex'],
    { ...opts, env: { ...opts.env, PLUGIN_ROOT: MAINTAINER_TOOLS } },
  )
  expect(JSON.parse(upgrades.stdout).hookSpecificOutput.additionalContext).toContain(
    'dtk-maintainer-tools:upgrade-toolkit',
  )
})
