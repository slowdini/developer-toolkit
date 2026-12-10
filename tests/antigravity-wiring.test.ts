import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT, configDir, initRepo, setUpBot, stubKeychain, writeConfig } from './helpers/bot.ts'
import {
  AGY_MARKER,
  antigravityEnvPath,
  backups,
  botSetup,
  CONFIGURE,
  gitconfigPath,
  includeKey,
  MARKER,
  profilePath,
  readSettings,
  settingsPath,
  zshenvPath,
} from './helpers/bot-setup.ts'
import { BOT_SCRIPTS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const GITHUB_BOT = join(BOT_SCRIPTS, 'github-bot')

// sandbox.ts looks programs up only in its stub dir and these system dirs; ubuntu-latest has no zsh.
const ZSH_AVAILABLE = ['/usr/bin/zsh', '/bin/zsh'].some((candidate) => existsSync(candidate))

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

function temporaryFiles(): string[] {
  return readdirSync(join(sandbox.root, 'tmp')).filter((entry) => entry.startsWith('dtk.'))
}

describe('antigravity wire and unwire', () => {
  beforeEach(() => {
    writeConfig(sandbox, { OWNERS: '"acme second-org"' })
  })

  test('wires Antigravity env file and .zshenv with --harness antigravity, and stays idempotent', async () => {
    writeFileSync(zshenvPath(sandbox), 'export ZSH_TEST=1\n')

    const result = await botSetup(sandbox, ['wire', '--harness', 'antigravity'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('new Antigravity session')
    const envText = readFileSync(antigravityEnvPath(sandbox), 'utf8')
    expect(envText).toContain('export GIT_CONFIG_COUNT=2')
    expect(envText).toContain(`export GIT_CONFIG_KEY_0='${includeKey('acme')}'`)
    expect(envText).toContain(`export GIT_CONFIG_VALUE_0='${gitconfigPath(sandbox)}'`)
    expect(envText).toContain(`export GIT_CONFIG_KEY_1='${includeKey('second-org')}'`)
    expect(envText).toContain(`export GIT_CONFIG_VALUE_1='${gitconfigPath(sandbox)}'`)
    expect(envText).toContain(join(configDir(sandbox), 'current', 'scripts', 'shims'))

    const zshenv = readFileSync(zshenvPath(sandbox), 'utf8')
    expect(zshenv).toStartWith('export ZSH_TEST=1\n')
    expect(zshenv).toContain(AGY_MARKER)
    expect(zshenv).toContain('ANTIGRAVITY_AGENT')
    expect(existsSync(settingsPath(sandbox))).toBe(false)

    const again = await botSetup(sandbox, ['wire', '--harness', 'antigravity'])
    expect(again.code).toBe(0)
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).toBe(zshenv)
    expect(backups(sandbox.home, '.zshenv').length).toBe(1)
  })

  async function expectBotOnlyUnderAntigravity(command: () => string[]): Promise<void> {
    setUpBot(sandbox)
    await botSetup(sandbox, [
      'configure',
      '--slug',
      'test-bot',
      '--app-id',
      '12345',
      '--bot-user-id',
      '999',
      '--owner',
      'acme',
    ])
    await botSetup(sandbox, ['wire', '--harness', 'antigravity'])
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell stub inspects GH_TOKEN
    sandbox.stub('gh', 'echo "gh_token=${GH_TOKEN:-none}"')

    const agyResult = await sandbox.run(command(), {
      cwd: repo,
      env: { ZDOTDIR: sandbox.home, ANTIGRAVITY_AGENT: '1' },
    })
    expect(agyResult.stderr).toBe('')
    expect(agyResult.code).toBe(0)
    expect(agyResult.stdout).toBe(
      '999+test-bot[bot]@users.noreply.github.com\ngh_token=ghs_testtoken\n',
    )

    const userResult = await sandbox.run(command(), {
      cwd: repo,
      env: { ZDOTDIR: sandbox.home, GH_TOKEN: 'user-token' },
    })
    expect(userResult.stderr).toBe('')
    expect(userResult.code).toBe(0)
    expect(userResult.stdout).toBe('human@example.com\ngh_token=user-token\n')
  }

  test('a POSIX shell sourcing .zshenv uses bot identity and gh shim only when ANTIGRAVITY_AGENT is set', async () => {
    await expectBotOnlyUnderAntigravity(() => [
      'bash',
      '-c',
      `. '${zshenvPath(sandbox)}' && git config user.email && gh pr list`,
    ])
  })

  test.skipIf(!ZSH_AVAILABLE)(
    'real non-interactive zsh uses bot identity and gh shim only when ANTIGRAVITY_AGENT is set',
    async () => {
      await expectBotOnlyUnderAntigravity(() => [
        'zsh',
        '-c',
        'git config user.email && gh pr list',
      ])
    },
  )

  test('unwire --harness antigravity removes the .zshenv line and antigravity.env, leaving untouched .zshenv alone', async () => {
    writeFileSync(zshenvPath(sandbox), 'export ZSH_TEST=1')
    const untouched = await botSetup(sandbox, ['unwire', '--harness', 'antigravity'])
    expect(untouched.code).toBe(0)
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).toBe('export ZSH_TEST=1')
    expect(backups(sandbox.home, '.zshenv')).toEqual([])

    await botSetup(sandbox, ['wire', '--harness', 'antigravity'])
    const result = await botSetup(sandbox, ['unwire', '--harness', 'antigravity'])
    expect(result.code).toBe(0)
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).toBe('export ZSH_TEST=1\n')
    expect(existsSync(antigravityEnvPath(sandbox))).toBe(false)
  })

  test('wire and unwire with --harness all manage both Claude Code and Antigravity, and reject --profile', async () => {
    const bad = await botSetup(sandbox, [
      'wire',
      '--harness',
      'all',
      '--profile',
      profilePath(sandbox),
    ])
    expect(bad.code).toBe(1)
    expect(bad.stderr).toContain('--profile')

    const badUnwire = await botSetup(sandbox, [
      'unwire',
      '--harness',
      'all',
      '--profile',
      profilePath(sandbox),
    ])
    expect(badUnwire.code).toBe(1)
    expect(badUnwire.stderr).toContain('--profile')

    const wired = await botSetup(sandbox, ['wire', '--harness', 'all'])
    expect(wired.code).toBe(0)
    expect(readSettings(sandbox).env?.GIT_CONFIG_KEY_0).toBe(includeKey('acme'))
    expect(readFileSync(profilePath(sandbox), 'utf8')).toContain(MARKER)
    expect(existsSync(antigravityEnvPath(sandbox))).toBe(true)
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).toContain(AGY_MARKER)

    const unwired = await botSetup(sandbox, ['unwire', '--harness', 'all'])
    expect(unwired.code).toBe(0)
    expect(readSettings(sandbox)).toEqual({})
    expect(readFileSync(profilePath(sandbox), 'utf8')).not.toContain(MARKER)
    expect(existsSync(antigravityEnvPath(sandbox))).toBe(false)
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).not.toContain(AGY_MARKER)
  })

  test('detects Antigravity automatically when ANTIGRAVITY_AGENT is set and CLAUDECODE is unset', async () => {
    const result = await botSetup(sandbox, ['wire'], { ANTIGRAVITY_AGENT: '1' })

    expect(result.code).toBe(0)
    expect(existsSync(antigravityEnvPath(sandbox))).toBe(true)
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).toContain(AGY_MARKER)
    expect(existsSync(settingsPath(sandbox))).toBe(false)
  })

  test('rejects unknown --harness values and bash without --profile for Antigravity', async () => {
    const unknown = await botSetup(sandbox, ['wire', '--harness', 'cursor'])
    expect(unknown.code).toBe(1)
    expect(unknown.stderr).toContain('--harness')

    const bashNoProfile = await botSetup(sandbox, ['wire', '--harness', 'antigravity'], {
      SHELL: '/bin/bash',
    })
    expect(bashNoProfile.code).toBe(1)
    expect(bashNoProfile.stderr).toContain('--profile')
  })

  test('wire for Antigravity fails cleanly when .zshenv cannot be written', async () => {
    writeFileSync(zshenvPath(sandbox), 'export ZSH_TEST=1\n')
    chmodSync(zshenvPath(sandbox), 0o444)

    const wireFail = await botSetup(sandbox, ['wire', '--harness', 'antigravity'])
    expect(wireFail.code).toBe(1)
    expect(wireFail.stderr).toContain(`couldn't write ${zshenvPath(sandbox)}`)
    expect(wireFail.stdout).not.toContain('new Antigravity session')
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).toBe('export ZSH_TEST=1\n')
    expect(temporaryFiles()).toEqual([])
  })

  test('unwire for Antigravity fails cleanly when .zshenv cannot be written', async () => {
    const wired = await botSetup(sandbox, ['wire', '--harness', 'antigravity'])
    expect(wired.code).toBe(0)
    chmodSync(zshenvPath(sandbox), 0o444)

    const unwireFail = await botSetup(sandbox, ['unwire', '--harness', 'antigravity'])
    expect(unwireFail.code).toBe(1)
    expect(readFileSync(zshenvPath(sandbox), 'utf8')).toContain(AGY_MARKER)
    expect(existsSync(antigravityEnvPath(sandbox))).toBe(true)
    expect(temporaryFiles()).toEqual([])
  })
})

describe('antigravity status and github-bot check', () => {
  test('reports wiring.harness and Antigravity wiring status, flagging new owners as missing', async () => {
    stubKeychain(sandbox)
    await botSetup(sandbox, [
      ...CONFIGURE,
      '--bot-user-id',
      BOT.userId,
      '--keychain-service',
      BOT.service,
    ])

    const claudeDefault = JSON.parse((await botSetup(sandbox, ['status'])).stdout)
    expect(claudeDefault.wiring.harness).toBe('claude')

    const agyInitial = JSON.parse(
      (await botSetup(sandbox, ['status'], { ANTIGRAVITY_AGENT: '1' })).stdout,
    )
    expect(agyInitial.wiring).toEqual({
      harness: 'antigravity',
      env_file: antigravityEnvPath(sandbox),
      owners_wired: [],
      owners_missing: ['acme'],
      profile: null,
    })

    await botSetup(sandbox, ['wire', '--harness', 'antigravity'])
    const agyWired = JSON.parse(
      (await botSetup(sandbox, ['status', '--harness', 'antigravity'])).stdout,
    )
    expect(agyWired.wiring).toEqual({
      harness: 'antigravity',
      env_file: antigravityEnvPath(sandbox),
      owners_wired: ['acme'],
      owners_missing: [],
      profile: zshenvPath(sandbox),
    })

    await botSetup(sandbox, ['configure', '--owner', 'second-org'])
    const agyMissing = JSON.parse(
      (await botSetup(sandbox, ['status', '--harness', 'antigravity'])).stdout,
    )
    expect(agyMissing.wiring.owners_wired).toEqual(['acme'])
    expect(agyMissing.wiring.owners_missing).toEqual(['second-org'])

    const bad = await botSetup(sandbox, ['status', '--harness', 'all'])
    expect(bad.code).toBe(1)
  })

  test('github-bot check gives Antigravity-specific Wiring and gh instructions when ANTIGRAVITY_AGENT is set', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')

    const unwired = await sandbox.run([GITHUB_BOT, 'check'], {
      cwd: repo,
      env: { ANTIGRAVITY_AGENT: '1' },
    })
    expect(unwired.stdout).toContain('bot-setup wire --harness antigravity')
    expect(unwired.stdout).toContain('new Antigravity session')

    const botRepo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', {
      asBot: true,
      name: 'bot-repo',
    })
    const noShim = await sandbox.run([GITHUB_BOT, 'check'], {
      cwd: botRepo,
      env: { ANTIGRAVITY_AGENT: '1' },
    })
    expect(noShim.stdout).toContain('bot-setup wire --harness antigravity')
    expect(noShim.stdout).toContain('new Antigravity session')
  })
})
