import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createPublicKey, createVerify } from 'node:crypto'
import { existsSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BOT,
  bearerTokens,
  configDir,
  initRepo,
  PRIVATE_KEY_PEM,
  setUpBot,
  stubGitHubApi,
  stubKeychain,
  writeConfig,
} from './helpers/bot.ts'
import { ghFunctionInSnapshotOf, shimPath } from './helpers/bot-setup.ts'
import { BOT_PLUGIN, BOT_SCRIPTS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const GITHUB_BOT = join(BOT_SCRIPTS, 'github-bot')

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

const SHIMS = join(BOT_SCRIPTS, 'shims')

// The shell Claude Code runs a command in: it sources the snapshot it built from the
// user's profile, runs the command, and has more to do afterwards.
function inSessionShell(snapshot: string, command: string): string[] {
  return [
    'bash',
    '-c',
    `source ${snapshot} 2>/dev/null || true && eval "${command}" && pwd -P >/dev/null`,
  ]
}

function cacheFiles(): string[] {
  const dir = join(sandbox.root, 'tmp')
  return readdirSync(dir, { recursive: true })
    .map((entry) => join(dir, String(entry)))
    .filter((path) => statSync(path).isFile())
}

describe('token', () => {
  test('prints an installation token for the repository it is given', async () => {
    setUpBot(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toBe(BOT.token)
    const urls = sandbox.calls('curl').map((args) => args.at(-1))
    expect(urls).toEqual([
      'https://api.github.com/repos/acme/widgets/installation',
      'https://api.github.com/app/installations/77/access_tokens',
    ])
  })

  test('signs its requests with a JWT issued by the App and signed with its key', async () => {
    setUpBot(sandbox)

    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    const [jwt] = bearerTokens(sandbox)
    const [header, payload, signature] = (jwt ?? '').split('.')
    expect(JSON.parse(Buffer.from(header ?? '', 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    })
    const claims = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())
    expect(claims.iss).toBe(BOT.appId)
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600)
    const verified = createVerify('RSA-SHA256')
      .update(`${header}.${payload}`)
      .verify(createPublicKey(PRIVATE_KEY_PEM), Buffer.from(signature ?? '', 'base64url'))
    expect(verified).toBe(true)
  })

  test("keeps the JWT off curl's command line, where other users could read it", async () => {
    setUpBot(sandbox)

    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(bearerTokens(sandbox).length).toBe(2)
    expect(sandbox.calls('curl').flat().join(' ')).not.toContain('Bearer')
  })

  test('reuses a cached token instead of asking GitHub again', async () => {
    setUpBot(sandbox)
    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])
    const callsAfterFirst = sandbox.calls('curl').length

    const second = await sandbox.run([GITHUB_BOT, 'token', 'acme/gadgets'])

    expect(second.stdout).toBe(BOT.token)
    expect(sandbox.calls('curl').length).toBe(callsAfterFirst)
  })

  test('keeps the cached token readable only by its owner', async () => {
    setUpBot(sandbox)

    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    const [file] = cacheFiles()
    expect(file).toBeDefined()
    expect(statSync(file ?? '').mode & 0o777).toBe(0o600)
  })

  test('asks for a new token once the cached one is 50 minutes old', async () => {
    setUpBot(sandbox)
    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])
    const [file] = cacheFiles()
    const old = new Date(Date.now() - 51 * 60 * 1000)
    utimesSync(file ?? '', old, old)
    const callsAfterFirst = sandbox.calls('curl').length

    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(sandbox.calls('curl').length).toBe(callsAfterFirst + 2)
  })

  test('asks for a new token when the cached one is empty', async () => {
    setUpBot(sandbox)
    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])
    const [file] = cacheFiles()
    writeFileSync(file ?? '', '')
    const callsAfterFirst = sandbox.calls('curl').length

    const result = await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(result.stdout).toBe(BOT.token)
    expect(sandbox.calls('curl').length).toBe(callsAfterFirst + 2)
  })

  test('leaves no half-written token where another call could read it', async () => {
    setUpBot(sandbox)

    await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(cacheFiles().map((file) => file.split('/').at(-1))).toEqual(['acme'])
  })

  test('defaults to the repository of the current directory, over HTTPS or SSH', async () => {
    setUpBot(sandbox)
    const https = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { name: 'https' })
    const ssh = await initRepo(sandbox, 'git@github.com:other/gadgets.git', { name: 'ssh' })

    await sandbox.run([GITHUB_BOT, 'token'], { cwd: https })
    await sandbox.run([GITHUB_BOT, 'token'], { cwd: ssh })

    const urls = sandbox.calls('curl').map((args) => args.at(-1))
    expect(urls).toContain('https://api.github.com/repos/acme/widgets/installation')
    expect(urls).toContain('https://api.github.com/repos/other/gadgets/installation')
  })

  test('reads the repository from a remote that carries a user name or an ssh:// scheme', async () => {
    setUpBot(sandbox)
    const withUser = await initRepo(sandbox, 'https://someone:s3cret@github.com/acme/widgets.git', {
      name: 'with-user',
    })
    const sshScheme = await initRepo(sandbox, 'ssh://git@github.com/other/gadgets.git', {
      name: 'ssh-scheme',
    })

    await sandbox.run([GITHUB_BOT, 'token'], { cwd: withUser })
    await sandbox.run([GITHUB_BOT, 'token'], { cwd: sshScheme })

    const urls = sandbox.calls('curl').map((args) => args.at(-1))
    expect(urls).toContain('https://api.github.com/repos/acme/widgets/installation')
    expect(urls).toContain('https://api.github.com/repos/other/gadgets/installation')
  })

  test('refuses anything that is not an owner/repo name', async () => {
    setUpBot(sandbox)

    for (const repo of ['../../etc/passwd', 'acme', 'acme/widgets/extra', 'acme/wid gets']) {
      const result = await sandbox.run([GITHUB_BOT, 'token', repo])
      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('not a GitHub repository')
    }
    expect(sandbox.calls('curl')).toEqual([])
  })

  test('fails outside a github.com repository', async () => {
    setUpBot(sandbox)
    const elsewhere = await initRepo(sandbox, 'https://gitlab.com/acme/widgets.git')

    const result = await sandbox.run([GITHUB_BOT, 'token'], { cwd: elsewhere })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(sandbox.calls('curl')).toEqual([])
  })

  test('fails without printing anything when the App is not installed on the repository', async () => {
    setUpBot(sandbox)
    stubGitHubApi(sandbox, { installed: false })

    const result = await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain("github-bot: test-bot isn't installed on acme/widgets")
  })

  test('fails when the private key is not in the key store', async () => {
    writeConfig(sandbox)
    stubKeychain(sandbox, { withKey: false })
    stubGitHubApi(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('github-bot: no private key in the key store')
    expect(sandbox.calls('curl')).toEqual([])
  })

  test('says how to set the bot up when there is no config', async () => {
    const result = await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("the bot isn't set up yet")
    expect(result.stderr).toContain('set-up-github-bot')
  })

  test('refuses a key store it does not know', async () => {
    setUpBot(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'token', 'acme/widgets'], {
      env: { DTK_KEYSTORE: 'libsecret' },
    })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('unknown key store: libsecret')
    expect(sandbox.calls('security')).toEqual([])
  })
})

describe('installed', () => {
  test('succeeds for a repository the App is installed on, without making a token', async () => {
    setUpBot(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'installed', 'acme/widgets'])

    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
    expect(sandbox.calls('curl').map((args) => args.at(-1))).toEqual([
      'https://api.github.com/repos/acme/widgets/installation',
    ])
  })

  test('asks GitHub even when a token for the owner is cached', async () => {
    setUpBot(sandbox)
    await sandbox.run([GITHUB_BOT, 'token', 'acme/other'])
    stubGitHubApi(sandbox, { installed: false })

    const result = await sandbox.run([GITHUB_BOT, 'installed', 'acme/widgets'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("isn't installed on acme/widgets")
  })
})

describe('git-credential', () => {
  const request = 'protocol=https\nhost=github.com\npath=acme/widgets.git\n\n'

  test('hands git the bot token for a github.com repository', async () => {
    setUpBot(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'git-credential', 'get'], { stdin: request })

    expect(result.code).toBe(0)
    expect(result.stdout).toBe(`username=x-access-token\npassword=${BOT.token}\n`)
    expect(sandbox.calls('curl')[0]?.at(-1)).toBe(
      'https://api.github.com/repos/acme/widgets/installation',
    )
  })

  test('stays silent for other hosts, so git moves on to the next helper', async () => {
    setUpBot(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'git-credential', 'get'], {
      stdin: 'protocol=https\nhost=gitlab.com\npath=acme/widgets.git\n\n',
    })

    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
    expect(sandbox.calls('curl')).toEqual([])
  })

  test('fails when git did not send the repository path', async () => {
    setUpBot(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'git-credential', 'get'], {
      stdin: 'protocol=https\nhost=github.com\n\n',
    })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('quit=true\n')
    expect(result.stderr).toContain('credential.useHttpPath')
  })

  test('ignores store and erase, because it keeps no credentials of its own', async () => {
    setUpBot(sandbox)

    for (const action of ['store', 'erase']) {
      const result = await sandbox.run([GITHUB_BOT, 'git-credential', action], { stdin: request })
      expect(result.code).toBe(0)
      expect(result.stdout).toBe('')
    }
    expect(sandbox.calls('curl')).toEqual([])
  })

  test('tells git to stop looking when the token cannot be issued', async () => {
    setUpBot(sandbox)
    stubGitHubApi(sandbox, { installed: false })

    const result = await sandbox.run([GITHUB_BOT, 'git-credential', 'get'], { stdin: request })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('quit=true\n')
    expect(result.stderr).toContain("isn't installed on acme/widgets")
  })

  test('stops before asking GitHub when the private key is missing', async () => {
    writeConfig(sandbox)
    stubKeychain(sandbox, { withKey: false })
    stubGitHubApi(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'git-credential', 'get'], { stdin: request })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('quit=true\n')
    expect(result.stderr).toContain('no private key in the key store')
    expect(sandbox.calls('curl')).toEqual([])
  })
})

describe('check', () => {
  test('reports the App, the key, its access and a working token in a bot repository', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

    const result = await sandbox.run([GITHUB_BOT, 'check'], {
      cwd: repo,
      env: { PATH: `${SHIMS}:${sandbox.bin}:/usr/bin:/bin` },
    })

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('App:       test-bot (id 12345)')
    expect(result.stdout).toContain('Key:       in the key store (test-service)')
    expect(result.stdout).toContain('Access:    contents:write, pull_requests:write')
    expect(result.stdout).toContain('Repo:      acme/widgets')
    expect(result.stdout).toContain(`Commits:   test-bot[bot] <${BOT.email}>`)
    expect(result.stdout).toContain('Token:     ok, pushes go as test-bot[bot]')
    expect(result.stdout).toContain('gh:        through the shim, as test-bot[bot]')
    expect(result.stdout).not.toContain(BOT.token)
  })

  // A session's shell has the gh function when the snapshot it was started from does.
  // The check is a child of that shell and can't see its functions, so it reads the
  // snapshot the shell sourced.
  test.each(['zsh', 'bash'] as const)(
    'sees the gh function in a snapshot that %s wrote',
    async (shell) => {
      setUpBot(sandbox)
      symlinkSync(BOT_PLUGIN, join(configDir(sandbox), 'current'))
      const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
      const snapshot = join(sandbox.root, 'snapshot.sh')
      writeFileSync(
        snapshot,
        `unalias -a 2>/dev/null || true\n${ghFunctionInSnapshotOf(shell, shimPath(sandbox))}`,
      )

      const result = await sandbox.run(inSessionShell(snapshot, `'${GITHUB_BOT}' check`), {
        cwd: repo,
      })

      expect(result.code).toBe(0)
      expect(result.stdout).toContain('gh:        through the shim, as test-bot[bot]')
    },
  )

  test("warns when the session's shell has no gh function and gh is not the shim", async () => {
    setUpBot(sandbox)
    symlinkSync(BOT_PLUGIN, join(configDir(sandbox), 'current'))
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    const snapshot = join(sandbox.root, 'snapshot.sh')
    writeFileSync(snapshot, 'other () {\n\techo "not gh"\n}\n')

    const result = await sandbox.run(inSessionShell(snapshot, `'${GITHUB_BOT}' check`), {
      cwd: repo,
    })

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Token:     ok, pushes go as test-bot[bot]')
    expect(result.stdout).toContain(
      `gh:        this shell runs ${join(sandbox.bin, 'gh')} without the bot's wrapper`,
    )
    expect(result.stdout).toContain('gh calls go out as you')
    expect(result.stdout).not.toContain('through the shim')
  })

  test('warns when the gh function is there and the shim it runs is not', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    const snapshot = join(sandbox.root, 'snapshot.sh')
    writeFileSync(snapshot, ghFunctionInSnapshotOf('zsh', shimPath(sandbox)))

    const result = await sandbox.run(inSessionShell(snapshot, `'${GITHUB_BOT}' check`), {
      cwd: repo,
    })

    expect(result.stdout).toContain('gh calls go out as you')
    expect(result.stdout).not.toContain('through the shim')
  })

  test('warns when an alias for gh hides the function', async () => {
    setUpBot(sandbox)
    symlinkSync(BOT_PLUGIN, join(configDir(sandbox), 'current'))
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    const snapshot = join(sandbox.root, 'snapshot.sh')
    writeFileSync(
      snapshot,
      `${ghFunctionInSnapshotOf('zsh', shimPath(sandbox))}alias -- gh='gh --repo acme/other'\n`,
    )

    const result = await sandbox.run(inSessionShell(snapshot, `'${GITHUB_BOT}' check`), {
      cwd: repo,
    })

    expect(result.stdout).toContain('gh calls go out as you')
    expect(result.stdout).not.toContain('through the shim')
  })

  test('warns when gh is neither wrapped nor the shim', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Token:     ok, pushes go as test-bot[bot]')
    expect(result.stdout).toContain(
      `gh:        this shell runs ${join(sandbox.bin, 'gh')} without the bot's wrapper`,
    )
    expect(result.stdout).toContain('gh calls go out as you')
    expect(result.stdout).not.toContain('through the shim')
  })

  test('says the bot is not used in a repository that commits as someone else', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/elsewhere/thing.git')

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Commits:   A Human <human@example.com>')
    expect(result.stdout).toContain('Token:     not used here, pushes and gh calls go as you')
  })

  test('says why git does not use the bot for an SSH remote of a configured owner', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'git@github.com:acme/widgets.git')

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.stdout).toContain('Repo:      acme/widgets')
    expect(result.stdout).toContain('Remote:    not an HTTPS URL')
    expect(result.stdout).toContain('git remote set-url origin https://github.com/acme/widgets.git')
  })

  test('says so when the remote spells a configured owner differently', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/Acme/widgets.git')

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.stdout).toContain('Remote:    spells the owner Acme')
    expect(result.stdout).toContain('git remote set-url origin https://github.com/acme/widgets.git')
  })

  test('says to start a new session when the remote is right but git is not wired', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')

    const result = await sandbox.run([GITHUB_BOT, 'check'], {
      cwd: repo,
      env: { CLAUDECODE: '1' },
    })

    expect(result.stdout).toContain('Commits:   A Human <human@example.com>')
    expect(result.stdout).toContain("Wiring:    this session doesn't include the bot's git config")
  })

  test("says the bot isn't active in a shell that is not a Claude Code or Antigravity session", async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.stdout).toContain('Commits:   A Human <human@example.com>')
    expect(result.stdout).toContain(
      "Wiring:    this shell isn't a Claude Code or Antigravity session",
    )
    expect(result.stdout).toContain('ask the agent to run this check')
    expect(result.stdout).not.toContain('bot-setup wire')
  })

  test('never prints credentials that are embedded in the remote URL', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://someone:s3cret@github.com/acme/widgets.git')

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.stdout).toContain('Repo:      acme/widgets')
    expect(result.stdout + result.stderr).not.toContain('s3cret')
  })

  test('says so when the origin remote is not on github.com', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'https://gitlab.com/acme/widgets.git')

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.code).toBe(0)
    expect(result.stdout).toContain("Repo:      (origin isn't a github.com repository)")
  })

  test('warns when a repository that commits as the bot pushes over SSH', async () => {
    setUpBot(sandbox)
    const repo = await initRepo(sandbox, 'git@github.com:acme/widgets.git', { asBot: true })

    const result = await sandbox.run([GITHUB_BOT, 'check'], { cwd: repo })

    expect(result.stdout).toContain('Remote:    SSH')
    expect(result.stdout).toContain('pushes go out with your SSH key')
  })

  test('reports a missing key without failing', async () => {
    writeConfig(sandbox)
    stubKeychain(sandbox, { withKey: false })
    stubGitHubApi(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'check'])

    expect(result.stdout).toContain('Key:       missing from the key store (test-service)')
  })

  test('works outside a repository', async () => {
    setUpBot(sandbox)

    const result = await sandbox.run([GITHUB_BOT, 'check'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Repo:      (not in a repository with an origin remote)')
  })
})

test('an unknown command prints the usage and exits 2', async () => {
  setUpBot(sandbox)

  const result = await sandbox.run([GITHUB_BOT, 'nonsense'])

  expect(result.code).toBe(2)
  expect(result.stdout).toContain('github-bot token [owner/repo]')
  expect(existsSync(GITHUB_BOT)).toBe(true)
})
