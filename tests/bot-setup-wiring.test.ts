import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configDir, writeConfig } from './helpers/bot.ts'
import {
  backups,
  botSetup,
  earlierShimLine,
  gitconfigPath,
  includeKey,
  legacyDir,
  MARKER,
  profilePath,
  readSettings,
  settingsPath,
  shimPath,
  writeLegacyInstall,
  writeSettings,
} from './helpers/bot-setup.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('wire', () => {
  beforeEach(() => {
    writeConfig(sandbox, { OWNERS: '"acme second-org"' })
  })

  test('adds a git include per owner to the settings and the shim line to the profile', async () => {
    const result = await botSetup(sandbox, ['wire'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(readSettings(sandbox).env).toEqual({
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: includeKey('acme'),
      GIT_CONFIG_VALUE_0: gitconfigPath(sandbox),
      GIT_CONFIG_KEY_1: includeKey('second-org'),
      GIT_CONFIG_VALUE_1: gitconfigPath(sandbox),
    })
    const profile = readFileSync(profilePath(sandbox), 'utf8')
    expect(profile).toContain(`gh() { if [ -x "${shimPath(sandbox)}" ]`)
    expect(profile).not.toContain('PATH')
    expect(profile).toContain(MARKER)
    expect(result.stdout).toContain('new Claude Code session')
  })

  test('keeps the settings and the git config entries that are already there', async () => {
    writeSettings(sandbox, {
      model: 'opus',
      env: {
        OTHER: 'kept',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
        GIT_CONFIG_VALUE_0: 'ex:',
      },
    })
    writeFileSync(profilePath(sandbox), 'export EDITOR=vim\n')

    await botSetup(sandbox, ['wire'])

    const settings = readSettings(sandbox)
    expect(settings.model).toBe('opus')
    expect(settings.env).toEqual({
      OTHER: 'kept',
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
      GIT_CONFIG_VALUE_0: 'ex:',
      GIT_CONFIG_KEY_1: includeKey('acme'),
      GIT_CONFIG_VALUE_1: gitconfigPath(sandbox),
      GIT_CONFIG_KEY_2: includeKey('second-org'),
      GIT_CONFIG_VALUE_2: gitconfigPath(sandbox),
    })
    expect(readFileSync(profilePath(sandbox), 'utf8')).toStartWith('export EDITOR=vim\n')
  })

  test('changes nothing when it runs a second time', async () => {
    await botSetup(sandbox, ['wire'])
    const settings = readFileSync(settingsPath(sandbox), 'utf8')
    const profile = readFileSync(profilePath(sandbox), 'utf8')

    const again = await botSetup(sandbox, ['wire'])

    expect(again.code).toBe(0)
    expect(readFileSync(settingsPath(sandbox), 'utf8')).toBe(settings)
    expect(readFileSync(profilePath(sandbox), 'utf8')).toBe(profile)
    expect(profile.split(MARKER).length - 1).toBe(1)
  })

  test('backs up each file before the first change, and not when nothing changes', async () => {
    writeSettings(sandbox, { model: 'opus' })
    writeFileSync(profilePath(sandbox), 'export EDITOR=vim\n')

    await botSetup(sandbox, ['wire'])
    await botSetup(sandbox, ['wire'])

    const settingsBackups = backups(join(sandbox.home, '.claude'), 'settings.json')
    expect(settingsBackups.length).toBe(1)
    expect(
      JSON.parse(readFileSync(join(sandbox.home, '.claude', settingsBackups[0] ?? ''), 'utf8')),
    ).toEqual({ model: 'opus' })
    expect(backups(sandbox.home, '.zshrc').length).toBe(1)
  })

  test('leaves a settings file it cannot parse untouched', async () => {
    mkdirSync(join(sandbox.home, '.claude'), { recursive: true })
    writeFileSync(settingsPath(sandbox), '{ not json')

    const result = await botSetup(sandbox, ['wire'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("isn't a JSON object")
    expect(readFileSync(settingsPath(sandbox), 'utf8')).toBe('{ not json')
    expect(existsSync(profilePath(sandbox))).toBe(false)
  })

  test('writes to the profile it is told to use', async () => {
    const custom = join(sandbox.home, '.bashrc')

    await botSetup(sandbox, ['wire', '--profile', custom], { SHELL: '/bin/bash' })

    expect(readFileSync(custom, 'utf8')).toContain(MARKER)
    expect(existsSync(profilePath(sandbox))).toBe(false)
  })

  // Claude Code builds the shell of each session from the profile, and keeps only the
  // functions and aliases the profile defines: PATH comes from Claude Code's own
  // process. A profile line that changes PATH never reaches a session, and gh then
  // runs as the user while git pushes as the bot.
  test('the gh function reaches a shell that keeps the functions of the profile and not its PATH', async () => {
    await botSetup(sandbox, ['wire'])
    mkdirSync(join(shimPath(sandbox), '..'), { recursive: true })
    writeFileSync(shimPath(sandbox), '#!/bin/bash\necho "shim: $*"\n')
    chmodSync(shimPath(sandbox), 0o755)
    sandbox.stub('gh', 'echo "plain gh: $*"')
    const snapshot = join(sandbox.root, 'snapshot.sh')

    await sandbox.run(['bash', '-c', `. '${profilePath(sandbox)}'; declare -f > '${snapshot}'`])
    const result = await sandbox.run(['bash', '-c', `. '${snapshot}'; gh pr list --limit 1`])

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('shim: pr list --limit 1\n')
  })

  test('the gh function runs plain gh when the plugin is gone', async () => {
    await botSetup(sandbox, ['wire'])
    sandbox.stub('gh', 'echo "plain gh: $*"')

    const result = await sandbox.run(['bash', '-c', `. '${profilePath(sandbox)}'; gh pr list`])

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('plain gh: pr list\n')
  })

  test.each(['0.1.0', '0.1.1'])(
    'replaces the shim line of %s, which only changed PATH',
    async (version) => {
      writeFileSync(
        profilePath(sandbox),
        `export EDITOR=vim\n${earlierShimLine(sandbox, version)}\n`,
      )

      const result = await botSetup(sandbox, ['wire'])

      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      const profile = readFileSync(profilePath(sandbox), 'utf8')
      expect(profile).toContain('export EDITOR=vim\n')
      expect(profile).not.toContain('PATH')
      expect(profile.split('\n').filter((line) => line.includes(MARKER))).toHaveLength(1)
      expect(result.stdout).toContain(`Added gh's shim to ${profilePath(sandbox)}`)
    },
  )

  test('unwire removes exactly what wire added', async () => {
    writeSettings(sandbox, {
      model: 'opus',
      env: {
        OTHER: 'kept',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
        GIT_CONFIG_VALUE_0: 'ex:',
      },
    })
    writeFileSync(profilePath(sandbox), 'export EDITOR=vim\n')
    await botSetup(sandbox, ['wire'])

    const result = await botSetup(sandbox, ['unwire'])

    expect(result.code).toBe(0)
    expect(readSettings(sandbox)).toEqual({
      model: 'opus',
      env: {
        OTHER: 'kept',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
        GIT_CONFIG_VALUE_0: 'ex:',
      },
    })
    expect(readFileSync(profilePath(sandbox), 'utf8')).toBe('export EDITOR=vim\n')
  })

  test('unwire drops the env block when nothing else is in it', async () => {
    await botSetup(sandbox, ['wire'])

    await botSetup(sandbox, ['unwire'])

    expect(readSettings(sandbox)).toEqual({})
  })
})

describe('migrate', () => {
  test('moves an older install over: config, owners, settings and profile', async () => {
    writeLegacyInstall(sandbox)

    const result = await botSetup(sandbox, ['migrate'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    const config = readFileSync(join(configDir(sandbox), 'config'), 'utf8')
    expect(config).toContain('APP_SLUG=old-bot\n')
    expect(config).toContain('APP_ID=777\n')
    expect(config).toContain('BOT_USER_ID=888\n')
    expect(config).toContain('OWNERS="acme"\n')
    expect(readSettings(sandbox)).toEqual({
      model: 'opus',
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: includeKey('acme'),
        GIT_CONFIG_VALUE_0: gitconfigPath(sandbox),
      },
    })
    const profile = readFileSync(profilePath(sandbox), 'utf8')
    expect(profile).not.toContain('.claude/github-bot')
    expect(profile).toContain(MARKER)
    expect(profile).toStartWith('export EDITOR=vim\n')
  })

  test('leaves the old folder in place and says what is left to do by hand', async () => {
    writeLegacyInstall(sandbox)

    const result = await botSetup(sandbox, ['migrate'])

    expect(existsSync(join(legacyDir(sandbox), 'config'))).toBe(true)
    expect(result.stdout).toContain('CLAUDE.md')
    expect(result.stdout).toContain(legacyDir(sandbox))
  })

  test('with --dry-run it only says what it would do', async () => {
    writeLegacyInstall(sandbox)
    const settings = readFileSync(settingsPath(sandbox), 'utf8')
    const profile = readFileSync(profilePath(sandbox), 'utf8')

    const result = await botSetup(sandbox, ['migrate', '--dry-run'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('old-bot')
    expect(result.stdout).toContain('acme')
    expect(existsSync(configDir(sandbox))).toBe(false)
    expect(readFileSync(settingsPath(sandbox), 'utf8')).toBe(settings)
    expect(readFileSync(profilePath(sandbox), 'utf8')).toBe(profile)
  })

  test('fails when there is no older install', async () => {
    const result = await botSetup(sandbox, ['migrate'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('no older install')
  })
})

describe('settings in an unusual state', () => {
  beforeEach(() => {
    writeConfig(sandbox)
    mkdirSync(join(sandbox.home, '.claude'), { recursive: true })
  })

  test('wire treats an empty settings file as one with no settings', async () => {
    writeFileSync(settingsPath(sandbox), '')

    const result = await botSetup(sandbox, ['wire'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Added the git include for acme')
    expect(readSettings(sandbox).env?.GIT_CONFIG_KEY_0).toBe(includeKey('acme'))
  })

  test('wire leaves a settings file that holds something other than an object untouched', async () => {
    writeFileSync(settingsPath(sandbox), '[1, 2]')

    const result = await botSetup(sandbox, ['wire'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("isn't a JSON object")
    expect(readFileSync(settingsPath(sandbox), 'utf8')).toBe('[1, 2]')
  })

  test('unwire leaves a profile that never had the shim line exactly as it was', async () => {
    writeFileSync(profilePath(sandbox), 'export EDITOR=vim')

    const result = await botSetup(sandbox, ['unwire'])

    expect(result.code).toBe(0)
    expect(readFileSync(profilePath(sandbox), 'utf8')).toBe('export EDITOR=vim')
    expect(backups(sandbox.home, '.zshrc')).toEqual([])
    expect(result.stdout).not.toContain("Removed gh's shim")
  })
})

describe('a write that fails', () => {
  beforeEach(() => {
    writeConfig(sandbox)
  })

  function temporaryFiles(): string[] {
    return readdirSync(join(sandbox.root, 'tmp')).filter((entry) => entry.startsWith('dtk.'))
  }

  test('wire fails, and claims nothing, when the profile cannot be written', async () => {
    writeFileSync(profilePath(sandbox), 'export EDITOR=vim\n')
    chmodSync(profilePath(sandbox), 0o444)

    const result = await botSetup(sandbox, ['wire'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`couldn't write ${profilePath(sandbox)}`)
    expect(result.stdout).not.toContain("Added gh's shim")
    expect(result.stdout).not.toContain('new Claude Code session')
    expect(readFileSync(profilePath(sandbox), 'utf8')).toBe('export EDITOR=vim\n')
    expect(temporaryFiles()).toEqual([])
  })

  test('wire fails, and claims nothing, when the settings cannot be written', async () => {
    writeSettings(sandbox, { model: 'opus' })
    chmodSync(settingsPath(sandbox), 0o444)

    const result = await botSetup(sandbox, ['wire'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`couldn't write ${settingsPath(sandbox)}`)
    expect(result.stdout).not.toContain('Added the git include')
    expect(readSettings(sandbox)).toEqual({ model: 'opus' })
    expect(existsSync(profilePath(sandbox))).toBe(false)
  })

  test('unwire fails, and claims nothing, when the profile cannot be written', async () => {
    await botSetup(sandbox, ['wire'])
    chmodSync(profilePath(sandbox), 0o444)

    const result = await botSetup(sandbox, ['unwire'])

    expect(result.code).toBe(1)
    expect(result.stdout).not.toContain("Removed gh's shim")
    expect(readFileSync(profilePath(sandbox), 'utf8')).toContain(MARKER)
  })

  test('migrate fails, and claims nothing, when the profile cannot be written', async () => {
    writeLegacyInstall(sandbox)
    chmodSync(profilePath(sandbox), 0o444)

    const result = await botSetup(sandbox, ['migrate'])

    expect(result.code).toBe(1)
    expect(result.stdout).not.toContain('Replaced the older gh wrapper')
    expect(result.stdout).not.toContain('Left to do by hand')
  })

  test('a run that succeeds leaves no temporary files behind either', async () => {
    writeSettings(sandbox, { model: 'opus' })

    await botSetup(sandbox, ['wire'])
    await botSetup(sandbox, ['unwire'])

    expect(temporaryFiles()).toEqual([])
  })
})
