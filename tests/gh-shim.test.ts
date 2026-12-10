import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT, initRepo, setUpBot, stubGitHubApi } from './helpers/bot.ts'
import { BOT_PLUGIN, BOT_SCRIPTS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const SHIMS = join(BOT_SCRIPTS, 'shims')

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
  setUpBot(sandbox)
  // Stands in for the real gh, which sits further along PATH than the shim.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: this is shell, not a template
  sandbox.stub('gh', 'echo "token=${GH_TOKEN:-none}"')
})

afterEach(() => {
  sandbox.cleanup()
})

function pathWith(shimDir: string): Record<string, string> {
  return { PATH: `${shimDir}:${sandbox.bin}:/usr/bin:/bin` }
}

test('runs gh with the bot token in a repository that commits as the bot', async () => {
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run(['bash', '-c', 'gh pr create --title "Two words"'], {
    cwd: repo,
    env: pathWith(SHIMS),
  })

  expect(result.stderr).toBe('')
  expect(result.stdout).toBe(`token=${BOT.token}\n`)
  expect(sandbox.calls('gh')).toEqual([['pr', 'create', '--title', 'Two words']])
})

test('leaves gh alone in a repository that commits as someone else', async () => {
  const repo = await initRepo(sandbox, 'https://github.com/elsewhere/thing.git')

  const result = await sandbox.run(['bash', '-c', 'gh pr list'], {
    cwd: repo,
    env: { ...pathWith(SHIMS), GH_TOKEN: 'the-users-own' },
  })

  expect(result.stdout).toBe('token=the-users-own\n')
  expect(sandbox.calls('curl')).toEqual([])
})

test('leaves gh alone outside a repository', async () => {
  const result = await sandbox.run(['bash', '-c', 'gh auth status'], { env: pathWith(SHIMS) })

  expect(result.stdout).toBe('token=none\n')
})

test('SDT_GH_AS_USER runs gh as the user even in a bot repository', async () => {
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run(['bash', '-c', 'gh api repos/acme/widgets'], {
    cwd: repo,
    env: { ...pathWith(SHIMS), SDT_GH_AS_USER: '1' },
  })

  expect(result.stdout).toBe('token=none\n')
  expect(sandbox.calls('curl')).toEqual([])
})

test('fails instead of running gh as the user when the bot token cannot be issued', async () => {
  stubGitHubApi(sandbox, { installed: false })
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run(['bash', '-c', 'gh pr create'], {
    cwd: repo,
    env: pathWith(SHIMS),
  })

  expect(result.code).toBe(1)
  expect(result.stderr).toContain("isn't installed on acme/widgets")
  expect(sandbox.calls('gh')).toEqual([])
})

test("passes gh's exit code through", async () => {
  sandbox.stub('gh', 'exit 3')

  const result = await sandbox.run(['bash', '-c', 'gh pr checks'], { env: pathWith(SHIMS) })

  expect(result.code).toBe(3)
})

test('skips itself when it is reached through a symlinked folder', async () => {
  const link = join(sandbox.home, 'current')
  symlinkSync(BOT_PLUGIN, link)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run(['bash', '-c', 'gh pr view'], {
    cwd: repo,
    env: pathWith(join(link, 'scripts', 'shims')),
  })

  expect(result.stdout).toBe(`token=${BOT.token}\n`)
  expect(sandbox.calls('gh')).toEqual([['pr', 'view']])
})

test('works when it is reached through a symlink to the file itself', async () => {
  const links = join(sandbox.root, 'links')
  mkdirSync(links)
  symlinkSync(join(SHIMS, 'gh'), join(links, 'gh'))
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run(['bash', '-c', 'gh pr view'], {
    cwd: repo,
    env: pathWith(links),
  })

  expect(result.stderr).toBe('')
  expect(result.stdout).toBe(`token=${BOT.token}\n`)
})

test('skips another copy of itself further along PATH instead of handing the call back and forth', async () => {
  const copy = join(sandbox.root, 'copy', 'scripts')
  cpSync(BOT_SCRIPTS, copy, { recursive: true })
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run(['bash', '-c', 'gh pr list'], {
    cwd: repo,
    env: { PATH: `${SHIMS}:${join(copy, 'shims')}:${sandbox.bin}:/usr/bin:/bin` },
  })

  expect(result.stdout).toBe(`token=${BOT.token}\n`)
  expect(sandbox.calls('gh')).toEqual([['pr', 'list']])
})

test('fails instead of running gh with an empty token', async () => {
  // A copy of the shim next to a github-bot that prints nothing and reports success.
  const fake = join(sandbox.root, 'fake', 'scripts')
  cpSync(SHIMS, join(fake, 'shims'), { recursive: true })
  writeFileSync(join(fake, 'github-bot'), '#!/bin/bash\nexit 0\n')
  chmodSync(join(fake, 'github-bot'), 0o755)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run(['bash', '-c', 'gh pr create'], {
    cwd: repo,
    env: pathWith(join(fake, 'shims')),
  })

  expect(result.code).toBe(1)
  expect(sandbox.calls('gh')).toEqual([])
})

test('says so when there is no gh behind it', async () => {
  const empty = join(sandbox.root, 'empty')
  mkdirSync(empty)

  const result = await sandbox.run(['/bin/bash', join(SHIMS, 'gh'), 'pr', 'list'], {
    env: { PATH: `${SHIMS}:${empty}` },
  })

  expect(result.code).toBe(127)
  expect(result.stderr).toContain('no gh on PATH behind the solo-developer-toolkit shim')
})
