import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BOT,
  configDir,
  keyFile,
  PLUGIN,
  PRIVATE_KEY_PEM,
  setUpBot,
  stubKeychain,
  writeConfig,
} from './helpers/bot.ts'
import {
  BOT_SETUP,
  botSetup,
  CONFIGURE,
  gitconfigPath,
  includeKey,
  profilePath,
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

describe('configure', () => {
  test('writes the config, the git include file and the link to the plugin', async () => {
    const result = await botSetup(sandbox, [...CONFIGURE, '--bot-user-id', BOT.userId])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    const config = readFileSync(join(configDir(sandbox), 'config'), 'utf8')
    expect(config).toContain('APP_SLUG=test-bot\n')
    expect(config).toContain('APP_ID=12345\n')
    expect(config).toContain('BOT_USER_ID=999\n')
    expect(config).toContain('KEYCHAIN_SERVICE=claude-github-bot\n')
    expect(config).toContain('OWNERS="acme"\n')
    const gitconfig = readFileSync(gitconfigPath(sandbox), 'utf8')
    expect(gitconfig).toContain('name = test-bot[bot]')
    expect(gitconfig).toContain(`email = ${BOT.email}`)
    expect(readlinkSync(join(configDir(sandbox), 'current'))).toBe(PLUGIN)
    expect(sandbox.calls('curl')).toEqual([])
  })

  test("looks up the bot's user ID when it is not given", async () => {
    sandbox.stub('curl', `echo '{"id": 4711}'`)

    const result = await botSetup(sandbox, CONFIGURE)

    expect(result.code).toBe(0)
    expect(sandbox.calls('curl')[0]?.at(-1)).toBe('https://api.github.com/users/test-bot%5Bbot%5D')
    expect(readFileSync(join(configDir(sandbox), 'config'), 'utf8')).toContain('BOT_USER_ID=4711\n')
  })

  test('adds an owner without losing the ones already there', async () => {
    await botSetup(sandbox, [...CONFIGURE, '--bot-user-id', BOT.userId])

    const result = await botSetup(sandbox, [
      'configure',
      '--owner',
      'second-org',
      '--owner',
      'acme',
    ])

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
      const result = await botSetup(sandbox, args)
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('bot-setup:')
    }
    expect(existsSync(join(configDir(sandbox), 'config'))).toBe(false)
  })

  test('says what is missing on a first run without the App details', async () => {
    const result = await botSetup(sandbox, ['configure', '--owner', 'acme'])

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

    const result = await botSetup(sandbox, ['store-key', pem])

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

    const result = await botSetup(sandbox, ['store-key', notKey])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("doesn't look like a private key")
    expect(existsSync(keyFile(sandbox))).toBe(false)
  })
})

describe('status', () => {
  test('reports a machine where nothing is set up', async () => {
    const result = await botSetup(sandbox, ['status'])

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
    await botSetup(sandbox, [
      ...CONFIGURE,
      '--bot-user-id',
      BOT.userId,
      '--keychain-service',
      BOT.service,
    ])
    await botSetup(sandbox, ['wire'])

    const status = JSON.parse((await botSetup(sandbox, ['status'])).stdout)

    expect(status.configured).toBe(true)
    expect(status.app_slug).toBe('test-bot')
    expect(status.app_id).toBe('12345')
    expect(status.owners).toEqual(['acme'])
    expect(status.key_stored).toBe(true)
    expect(status.current_link).toBe('ok')
    expect(status.wiring.owners_wired).toEqual(['acme'])
    expect(status.wiring.owners_missing).toEqual([])
    expect(status.wiring.profile).toBe(profilePath(sandbox))
  })

  test('reports owners that are configured but not wired yet', async () => {
    writeConfig(sandbox, { OWNERS: '"acme second-org"' })
    stubKeychain(sandbox)
    writeSettings(sandbox, {
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: includeKey('acme'),
        GIT_CONFIG_VALUE_0: gitconfigPath(sandbox),
      },
    })

    const status = JSON.parse((await botSetup(sandbox, ['status'])).stdout)

    expect(status.wiring.owners_wired).toEqual(['acme'])
    expect(status.wiring.owners_missing).toEqual(['second-org'])
    expect(status.current_link).toBe('missing')
  })

  test('finds an older install under ~/.claude/github-bot', async () => {
    writeLegacyInstall(sandbox)

    const status = JSON.parse((await botSetup(sandbox, ['status'])).stdout)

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

    const result = await botSetup(sandbox, ['create-app', '--name', 'me-claude'], {
      SDT_NO_BROWSER: '1',
    })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('already set up')
  })
})

test('an unknown command prints the usage and exits 2', async () => {
  const result = await botSetup(sandbox, ['nonsense'])

  expect(result.code).toBe(2)
  expect(result.stdout).toContain('bot-setup status')
})
