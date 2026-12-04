// git itself, run with the files bot-setup writes and the environment `wire` gives a session.

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { BOT, initRepo, stubGitHubApi, stubKeychain } from './helpers/bot.ts'
import { botSetup, CONFIGURE, wiringEnv } from './helpers/bot-setup.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const CREDENTIAL_REQUEST = 'protocol=https\nhost=github.com\npath=acme/widgets.git\n\n'

let sandbox: Sandbox

beforeEach(async () => {
  sandbox = createSandbox()
  stubKeychain(sandbox)
  stubGitHubApi(sandbox)
  await botSetup(sandbox, [
    ...CONFIGURE,
    '--bot-user-id',
    BOT.userId,
    '--keychain-service',
    BOT.service,
  ])
})

afterEach(() => {
  sandbox.cleanup()
})

test('git commits as the bot and gets the bot token through the files bot-setup wrote', async () => {
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
  const wiring = wiringEnv(sandbox, 'acme')

  const email = await sandbox.run(['git', 'config', 'user.email'], { cwd: repo, env: wiring })
  const credential = await sandbox.run(['git', 'credential', 'fill'], {
    cwd: repo,
    env: wiring,
    stdin: CREDENTIAL_REQUEST,
  })

  expect(email.stdout.trim()).toBe(BOT.email)
  expect(credential.stderr).toBe('')
  expect(credential.stdout).toContain('username=x-access-token\n')
  expect(credential.stdout).toContain(`password=${BOT.token}\n`)
})

test('the include leaves repositories of other owners alone', async () => {
  const repo = await initRepo(sandbox, 'https://github.com/elsewhere/thing.git')

  const email = await sandbox.run(['git', 'config', 'user.email'], {
    cwd: repo,
    env: wiringEnv(sandbox, 'acme'),
  })

  expect(email.stdout.trim()).toBe('human@example.com')
})
