import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  BOT,
  configDir,
  initRepo,
  keyFile,
  PLUGIN,
  PRIVATE_KEY_PEM,
  SCRIPTS,
  setUpBot,
  stubGitHubApi,
  stubKeychain,
  writeConfig,
} from './helpers/bot.ts'
import { createSandbox, type RunResult, type Sandbox } from './helpers/sandbox.ts'

const BOT_SETUP = join(SCRIPTS, 'bot-setup')
const MARKER = '# solo-developer-toolkit'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

function botSetup(args: string[], env: Record<string, string> = {}): Promise<RunResult> {
  return sandbox.run([BOT_SETUP, ...args], { env: { SHELL: '/bin/zsh', ...env } })
}

function settingsPath(): string {
  return join(sandbox.home, '.claude', 'settings.json')
}

function readSettings(): { env?: Record<string, string>; [key: string]: unknown } {
  return JSON.parse(readFileSync(settingsPath(), 'utf8'))
}

function writeSettings(value: unknown): void {
  mkdirSync(join(sandbox.home, '.claude'), { recursive: true })
  writeFileSync(settingsPath(), `${JSON.stringify(value, null, 2)}\n`)
}

function profilePath(): string {
  return join(sandbox.home, '.zshrc')
}

function includeKey(owner: string): string {
  return `includeIf.hasconfig:remote.*.url:https://github.com/${owner}/**.path`
}

function gitconfigPath(): string {
  return join(configDir(sandbox), 'bot.gitconfig')
}

function backups(dir: string, name: string): string[] {
  return readdirSync(dir).filter((entry) => entry.startsWith(`${name}.sdt-backup-`))
}

const CONFIGURE = ['configure', '--slug', BOT.slug, '--app-id', BOT.appId, '--owner', 'acme']

describe('configure', () => {
  test('writes the config, the git include file and the link to the plugin', async () => {
    const result = await botSetup([...CONFIGURE, '--bot-user-id', BOT.userId])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    const config = readFileSync(join(configDir(sandbox), 'config'), 'utf8')
    expect(config).toContain('APP_SLUG=test-bot\n')
    expect(config).toContain('APP_ID=12345\n')
    expect(config).toContain('BOT_USER_ID=999\n')
    expect(config).toContain('KEYCHAIN_SERVICE=claude-github-bot\n')
    expect(config).toContain('OWNERS="acme"\n')
    const gitconfig = readFileSync(gitconfigPath(), 'utf8')
    expect(gitconfig).toContain('name = test-bot[bot]')
    expect(gitconfig).toContain(`email = ${BOT.email}`)
    expect(readlinkSync(join(configDir(sandbox), 'current'))).toBe(PLUGIN)
    expect(sandbox.calls('curl')).toEqual([])
  })

  test("looks up the bot's user ID when it is not given", async () => {
    sandbox.stub('curl', `echo '{"id": 4711}'`)

    const result = await botSetup(CONFIGURE)

    expect(result.code).toBe(0)
    expect(sandbox.calls('curl')[0]?.at(-1)).toBe('https://api.github.com/users/test-bot%5Bbot%5D')
    expect(readFileSync(join(configDir(sandbox), 'config'), 'utf8')).toContain('BOT_USER_ID=4711\n')
  })

  test('git commits as the bot and gets the bot token through the files it wrote', async () => {
    stubKeychain(sandbox)
    stubGitHubApi(sandbox)
    await botSetup([...CONFIGURE, '--bot-user-id', BOT.userId, '--keychain-service', BOT.service])
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    const wiring = {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: includeKey('acme'),
      GIT_CONFIG_VALUE_0: gitconfigPath(),
    }

    const email = await sandbox.run(['git', 'config', 'user.email'], { cwd: repo, env: wiring })
    const credential = await sandbox.run(['git', 'credential', 'fill'], {
      cwd: repo,
      env: wiring,
      stdin: 'protocol=https\nhost=github.com\npath=acme/widgets.git\n\n',
    })

    expect(email.stdout.trim()).toBe(BOT.email)
    expect(credential.stderr).toBe('')
    expect(credential.stdout).toContain('username=x-access-token\n')
    expect(credential.stdout).toContain(`password=${BOT.token}\n`)
  })

  test('the include leaves repositories of other owners alone', async () => {
    await botSetup([...CONFIGURE, '--bot-user-id', BOT.userId])
    const repo = await initRepo(sandbox, 'https://github.com/elsewhere/thing.git')

    const email = await sandbox.run(['git', 'config', 'user.email'], {
      cwd: repo,
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: includeKey('acme'),
        GIT_CONFIG_VALUE_0: gitconfigPath(),
      },
    })

    expect(email.stdout.trim()).toBe('human@example.com')
  })

  test('adds an owner without losing the ones already there', async () => {
    await botSetup([...CONFIGURE, '--bot-user-id', BOT.userId])

    const result = await botSetup(['configure', '--owner', 'second-org', '--owner', 'acme'])

    expect(result.code).toBe(0)
    const config = readFileSync(join(configDir(sandbox), 'config'), 'utf8')
    expect(config).toContain('OWNERS="acme second-org"\n')
    expect(config).toContain('APP_ID=12345\n')
  })

  test('refuses values that are not a plain slug, number or owner name', async () => {
    const bad = [
      ['configure', '--slug', 'x; touch pwned', '--app-id', '1', '--owner', 'acme'],
      ['configure', '--slug', 'ok', '--app-id', '1 || true', '--owner', 'acme'],
      ['configure', '--slug', 'ok', '--app-id', '1', '--owner', '$(whoami)'],
      ['configure', '--slug', 'ok', '--app-id', '1', '--owner', 'acme', '--bot-user-id', 'x'],
    ]

    for (const args of bad) {
      const result = await botSetup(args)
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('bot-setup:')
    }
    expect(existsSync(join(configDir(sandbox), 'config'))).toBe(false)
  })

  test('says what is missing on a first run without the App details', async () => {
    const result = await botSetup(['configure', '--owner', 'acme'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('--slug')
  })
})

describe('store-key', () => {
  test('puts the key file into the key store, base64-encoded', async () => {
    writeConfig(sandbox)
    stubKeychain(sandbox, { withKey: false })
    const pem = join(sandbox.home, 'downloaded.pem')
    writeFileSync(pem, PRIVATE_KEY_PEM)

    const result = await botSetup(['store-key', pem])

    expect(result.code).toBe(0)
    const stored = readFileSync(keyFile(sandbox), 'utf8').trim()
    expect(Buffer.from(stored, 'base64').toString()).toBe(PRIVATE_KEY_PEM)
    const call = sandbox.calls('security').find((args) => args[0] === 'add-generic-password')
    expect(call).toContain(BOT.service)
    expect(result.stdout).not.toContain('PRIVATE KEY')
    expect(result.stdout).toContain(pem)
  })

  test('refuses a file that is not a private key', async () => {
    writeConfig(sandbox)
    stubKeychain(sandbox, { withKey: false })
    const notKey = join(sandbox.home, 'notes.txt')
    writeFileSync(notKey, 'hello')

    const result = await botSetup(['store-key', notKey])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("doesn't look like a private key")
    expect(existsSync(keyFile(sandbox))).toBe(false)
  })
})

describe('wire', () => {
  beforeEach(() => {
    writeConfig(sandbox, { OWNERS: '"acme second-org"' })
  })

  test('adds a git include per owner to the settings and the shim line to the profile', async () => {
    const result = await botSetup(['wire'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(readSettings().env).toEqual({
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: includeKey('acme'),
      GIT_CONFIG_VALUE_0: gitconfigPath(),
      GIT_CONFIG_KEY_1: includeKey('second-org'),
      GIT_CONFIG_VALUE_1: gitconfigPath(),
    })
    const profile = readFileSync(profilePath(), 'utf8')
    expect(profile).toContain(`${configDir(sandbox)}/current/scripts/shims:$PATH`)
    expect(profile).toContain('CLAUDECODE')
    expect(profile).toContain(MARKER)
    expect(result.stdout).toContain('new Claude Code session')
  })

  test('keeps the settings and the git config entries that are already there', async () => {
    writeSettings({
      model: 'opus',
      env: {
        OTHER: 'kept',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
        GIT_CONFIG_VALUE_0: 'ex:',
      },
    })
    writeFileSync(profilePath(), 'export EDITOR=vim\n')

    await botSetup(['wire'])

    const settings = readSettings()
    expect(settings.model).toBe('opus')
    expect(settings.env).toEqual({
      OTHER: 'kept',
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
      GIT_CONFIG_VALUE_0: 'ex:',
      GIT_CONFIG_KEY_1: includeKey('acme'),
      GIT_CONFIG_VALUE_1: gitconfigPath(),
      GIT_CONFIG_KEY_2: includeKey('second-org'),
      GIT_CONFIG_VALUE_2: gitconfigPath(),
    })
    expect(readFileSync(profilePath(), 'utf8')).toStartWith('export EDITOR=vim\n')
  })

  test('changes nothing when it runs a second time', async () => {
    await botSetup(['wire'])
    const settings = readFileSync(settingsPath(), 'utf8')
    const profile = readFileSync(profilePath(), 'utf8')

    const again = await botSetup(['wire'])

    expect(again.code).toBe(0)
    expect(readFileSync(settingsPath(), 'utf8')).toBe(settings)
    expect(readFileSync(profilePath(), 'utf8')).toBe(profile)
    expect(profile.split(MARKER).length - 1).toBe(1)
  })

  test('backs up each file before the first change, and not when nothing changes', async () => {
    writeSettings({ model: 'opus' })
    writeFileSync(profilePath(), 'export EDITOR=vim\n')

    await botSetup(['wire'])
    await botSetup(['wire'])

    const settingsBackups = backups(join(sandbox.home, '.claude'), 'settings.json')
    expect(settingsBackups.length).toBe(1)
    expect(
      JSON.parse(readFileSync(join(sandbox.home, '.claude', settingsBackups[0] ?? ''), 'utf8')),
    ).toEqual({ model: 'opus' })
    expect(backups(sandbox.home, '.zshrc').length).toBe(1)
  })

  test('leaves a settings file it cannot parse untouched', async () => {
    mkdirSync(join(sandbox.home, '.claude'), { recursive: true })
    writeFileSync(settingsPath(), '{ not json')

    const result = await botSetup(['wire'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("isn't valid JSON")
    expect(readFileSync(settingsPath(), 'utf8')).toBe('{ not json')
    expect(existsSync(profilePath())).toBe(false)
  })

  test('writes to the profile it is told to use', async () => {
    const custom = join(sandbox.home, '.bashrc')

    await botSetup(['wire', '--profile', custom], { SHELL: '/bin/bash' })

    expect(readFileSync(custom, 'utf8')).toContain(MARKER)
    expect(existsSync(profilePath())).toBe(false)
  })

  test('the shim line puts the shim first on PATH only in Claude Code sessions', async () => {
    await botSetup(['wire'])
    const script = `. '${profilePath()}'; printf '%s' "$PATH"`
    const shims = `${configDir(sandbox)}/current/scripts/shims`

    const inside = await sandbox.run(['bash', '-c', script], { env: { CLAUDECODE: '1' } })
    const outside = await sandbox.run(['bash', '-c', script])

    expect(inside.stdout.split(':')[0]).toBe(shims)
    expect(outside.stdout).not.toContain(shims)
  })

  test('unwire removes exactly what wire added', async () => {
    writeSettings({
      model: 'opus',
      env: {
        OTHER: 'kept',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
        GIT_CONFIG_VALUE_0: 'ex:',
      },
    })
    writeFileSync(profilePath(), 'export EDITOR=vim\n')
    await botSetup(['wire'])

    const result = await botSetup(['unwire'])

    expect(result.code).toBe(0)
    expect(readSettings()).toEqual({
      model: 'opus',
      env: {
        OTHER: 'kept',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'url.https://example.com/.insteadOf',
        GIT_CONFIG_VALUE_0: 'ex:',
      },
    })
    expect(readFileSync(profilePath(), 'utf8')).toBe('export EDITOR=vim\n')
  })

  test('unwire drops the env block when nothing else is in it', async () => {
    await botSetup(['wire'])

    await botSetup(['unwire'])

    expect(readSettings()).toEqual({})
  })
})

describe('status', () => {
  test('reports a machine where nothing is set up', async () => {
    const result = await botSetup(['status'])

    expect(result.code).toBe(0)
    const status = JSON.parse(result.stdout)
    expect(status.configured).toBe(false)
    expect(status.key_stored).toBe(false)
    expect(status.current_link).toBe('missing')
    expect(status.wiring.owners_wired).toEqual([])
    expect(status.wiring.profile).toBeNull()
    expect(status.legacy.found).toBe(false)
    expect(status.config_dir).toBe(configDir(sandbox))
  })

  test('reports a finished setup', async () => {
    stubKeychain(sandbox)
    await botSetup([...CONFIGURE, '--bot-user-id', BOT.userId, '--keychain-service', BOT.service])
    await botSetup(['wire'])

    const status = JSON.parse((await botSetup(['status'])).stdout)

    expect(status.configured).toBe(true)
    expect(status.app_slug).toBe('test-bot')
    expect(status.app_id).toBe('12345')
    expect(status.owners).toEqual(['acme'])
    expect(status.key_stored).toBe(true)
    expect(status.current_link).toBe('ok')
    expect(status.wiring.owners_wired).toEqual(['acme'])
    expect(status.wiring.owners_missing).toEqual([])
    expect(status.wiring.profile).toBe(profilePath())
  })

  test('reports owners that are configured but not wired yet', async () => {
    writeConfig(sandbox, { OWNERS: '"acme second-org"' })
    stubKeychain(sandbox)
    writeSettings({
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: includeKey('acme'),
        GIT_CONFIG_VALUE_0: gitconfigPath(),
      },
    })

    const status = JSON.parse((await botSetup(['status'])).stdout)

    expect(status.wiring.owners_wired).toEqual(['acme'])
    expect(status.wiring.owners_missing).toEqual(['second-org'])
    expect(status.current_link).toBe('missing')
  })

  test('finds an older install under ~/.claude/github-bot', async () => {
    writeLegacyInstall()

    const status = JSON.parse((await botSetup(['status'])).stdout)

    expect(status.legacy.found).toBe(true)
    expect(status.legacy.app_slug).toBe('old-bot')
    expect(status.legacy.owners).toEqual(['acme'])
  })

  test('lists the programs it needs and cannot find', async () => {
    const result = await sandbox.run(['/bin/bash', BOT_SETUP, 'status'], {
      env: { PATH: `${sandbox.bin}:/usr/bin:/bin` },
    })

    const status = JSON.parse(result.stdout)
    expect(status.missing_tools).toEqual([])
  })
})

function legacyDir(): string {
  return join(sandbox.home, '.claude', 'github-bot')
}

function writeLegacyInstall(): void {
  mkdirSync(legacyDir(), { recursive: true })
  writeFileSync(
    join(legacyDir(), 'config'),
    [
      '# Settings for github-bot. Sourced by the github-bot script.',
      'APP_SLUG=old-bot',
      'APP_ID=777',
      'BOT_USER_ID=888',
      'KEYCHAIN_SERVICE=claude-github-bot',
      '',
    ].join('\n'),
  )
  writeFileSync(join(legacyDir(), 'bot.gitconfig'), '[user]\n\tname = old-bot[bot]\n')
  writeSettings({
    model: 'opus',
    env: {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: includeKey('acme'),
      GIT_CONFIG_VALUE_0: join(legacyDir(), 'bot.gitconfig'),
    },
  })
  writeFileSync(
    profilePath(),
    [
      'export EDITOR=vim',
      '',
      '# Claude Code sessions: gh uses the old-bot bot in bot repos (~/.claude/github-bot/README.md)',
      '[[ -f ~/.claude/github-bot/shell.zsh ]] && source ~/.claude/github-bot/shell.zsh',
      '',
    ].join('\n'),
  )
}

describe('migrate', () => {
  test('moves an older install over: config, owners, settings and profile', async () => {
    writeLegacyInstall()

    const result = await botSetup(['migrate'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    const config = readFileSync(join(configDir(sandbox), 'config'), 'utf8')
    expect(config).toContain('APP_SLUG=old-bot\n')
    expect(config).toContain('APP_ID=777\n')
    expect(config).toContain('BOT_USER_ID=888\n')
    expect(config).toContain('OWNERS="acme"\n')
    expect(readSettings()).toEqual({
      model: 'opus',
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: includeKey('acme'),
        GIT_CONFIG_VALUE_0: gitconfigPath(),
      },
    })
    const profile = readFileSync(profilePath(), 'utf8')
    expect(profile).not.toContain('.claude/github-bot')
    expect(profile).toContain(MARKER)
    expect(profile).toStartWith('export EDITOR=vim\n')
  })

  test('leaves the old folder in place and says what is left to do by hand', async () => {
    writeLegacyInstall()

    const result = await botSetup(['migrate'])

    expect(existsSync(join(legacyDir(), 'config'))).toBe(true)
    expect(result.stdout).toContain('CLAUDE.md')
    expect(result.stdout).toContain(legacyDir())
  })

  test('with --dry-run it only says what it would do', async () => {
    writeLegacyInstall()
    const settings = readFileSync(settingsPath(), 'utf8')
    const profile = readFileSync(profilePath(), 'utf8')

    const result = await botSetup(['migrate', '--dry-run'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('old-bot')
    expect(result.stdout).toContain('acme')
    expect(existsSync(configDir(sandbox))).toBe(false)
    expect(readFileSync(settingsPath(), 'utf8')).toBe(settings)
    expect(readFileSync(profilePath(), 'utf8')).toBe(profile)
  })

  test('fails when there is no older install', async () => {
    const result = await botSetup(['migrate'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('no older install')
  })
})

describe('create-app', () => {
  async function readUntil(stream: ReadableStream<Uint8Array>, pattern: RegExp): Promise<string> {
    const decoder = new TextDecoder()
    let text = ''
    for await (const chunk of stream) {
      text += decoder.decode(chunk)
      const match = text.match(pattern)
      if (match?.[1]) return match[1]
    }
    throw new Error(`the stream ended without ${pattern}: ${text}`)
  }

  function stubConversion(): void {
    const conversion = JSON.stringify({
      id: 4242,
      slug: 'me-claude',
      owner: { login: 'me' },
      pem: PRIVATE_KEY_PEM,
      webhook_secret: null,
    })
    writeFileSync(join(sandbox.root, 'conversion.json'), conversion)
    sandbox.stub(
      'curl',
      `for arg in "$@"; do url=$arg; done
case "$url" in
  */app-manifests/the-code/conversions) cat '${join(sandbox.root, 'conversion.json')}' ;;
  */users/me-claude%5Bbot%5D) echo '{"id": 555}' ;;
  *) echo "curl stub: unexpected url $url" >&2; exit 22 ;;
esac`,
    )
  }

  test('registers the App through the manifest flow and stores its key', async () => {
    stubKeychain(sandbox, { withKey: false })
    stubConversion()
    const child = sandbox.spawn([BOT_SETUP, 'create-app', '--name', 'me-claude'], {
      env: { SDT_NO_BROWSER: '1' },
    })
    const base = await readUntil(child.stderr, /(http:\/\/127\.0\.0\.1:\d+)\//)

    const page = await (await fetch(`${base}/`)).text()
    const action = page.match(/action="([^"]+)"/)?.[1] ?? ''
    const state = new URL(action).searchParams.get('state') ?? ''
    const manifest = JSON.parse(
      (page.match(/name="manifest" value="([^"]+)"/)?.[1] ?? '').replaceAll('&quot;', '"'),
    )
    const wrongState = await fetch(`${base}/callback?code=the-code&state=wrong`)
    const callback = await fetch(`${base}/callback?code=the-code&state=${state}`)
    const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])

    expect(action).toStartWith('https://github.com/settings/apps/new?state=')
    expect(manifest.name).toBe('me-claude')
    expect(manifest.public).toBe(false)
    expect(manifest.hook_attributes.active).toBe(false)
    expect(manifest.redirect_url).toBe(`${base}/callback`)
    expect(manifest.default_permissions).toEqual({
      contents: 'write',
      pull_requests: 'write',
      issues: 'write',
      workflows: 'write',
      checks: 'read',
      statuses: 'read',
      actions: 'read',
    })
    expect(wrongState.status).toBe(400)
    expect(callback.status).toBe(200)
    expect(code).toBe(0)
    const stored = readFileSync(keyFile(sandbox), 'utf8').trim()
    expect(Buffer.from(stored, 'base64').toString().trim()).toBe(PRIVATE_KEY_PEM.trim())
    const config = readFileSync(join(configDir(sandbox), 'config'), 'utf8')
    expect(config).toContain('APP_SLUG=me-claude\n')
    expect(config).toContain('APP_ID=4242\n')
    expect(config).toContain('BOT_USER_ID=555\n')
    expect(config).toContain('OWNERS="me"\n')
    expect(stdout).not.toContain('PRIVATE KEY')
    expect(stdout).toContain('https://github.com/apps/me-claude/installations/new')
  })

  test('registers under an organization when asked to', async () => {
    stubKeychain(sandbox, { withKey: false })
    stubConversion()
    const child = sandbox.spawn(
      [BOT_SETUP, 'create-app', '--name', 'me-claude', '--org', 'my-org'],
      { env: { SDT_NO_BROWSER: '1' } },
    )
    const base = await readUntil(child.stderr, /(http:\/\/127\.0\.0\.1:\d+)\//)

    const page = await (await fetch(`${base}/`)).text()
    child.kill()
    await child.exited

    expect(page).toContain(
      'action="https://github.com/organizations/my-org/settings/apps/new?state=',
    )
  })

  test('refuses to replace a bot that is already set up', async () => {
    setUpBot(sandbox)

    const result = await botSetup(['create-app', '--name', 'me-claude'], { SDT_NO_BROWSER: '1' })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('already set up')
  })
})

test('an unknown command prints the usage and exits 2', async () => {
  const result = await botSetup(['nonsense'])

  expect(result.code).toBe(2)
  expect(result.stdout).toContain('bot-setup status')
})
