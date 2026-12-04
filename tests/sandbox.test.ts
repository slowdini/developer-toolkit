import { afterEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let sandbox: Sandbox | undefined

afterEach(() => {
  sandbox?.cleanup()
  sandbox = undefined
})

test('a stub records each call and replays its handler', async () => {
  sandbox = createSandbox()
  sandbox.stub('gh', 'echo "{\\"login\\":\\"octocat\\"}"')

  const result = await sandbox.run(['bash', '-c', 'gh api user --jq .login; gh "two words" last'])

  expect(result.code).toBe(0)
  expect(result.stdout).toContain('"login":"octocat"')
  expect(sandbox.calls('gh')).toEqual([
    ['api', 'user', '--jq', '.login'],
    ['two words', 'last'],
  ])
})

test('a stub can read the stdin it was given', async () => {
  sandbox = createSandbox()
  sandbox.stub('gh', 'cat')

  const result = await sandbox.run(['bash', '-c', 'printf payload | gh api --input -'])

  expect(result.stdout).toBe('payload')
})

test('network and keychain tools fail loudly until a test stubs them', async () => {
  sandbox = createSandbox()

  for (const tool of ['gh', 'curl', 'security']) {
    const result = await sandbox.run([tool, 'anything'])
    expect(result.code).toBe(97)
    expect(result.stderr).toContain(`unexpected call: ${tool} anything`)
  }
})

test('HOME and the config directory live inside the sandbox', async () => {
  sandbox = createSandbox()

  const result = await sandbox.run(['bash', '-c', 'printf "%s\\n%s" "$HOME" "$XDG_CONFIG_HOME"'])

  const [home, config] = result.stdout.split('\n')
  expect(home).toBe(sandbox.home)
  expect(config).toBe(`${sandbox.home}/.config`)
  expect(existsSync(sandbox.home)).toBe(true)
})

test('cleanup removes the sandbox', () => {
  const temporary = createSandbox()
  temporary.cleanup()
  expect(existsSync(temporary.root)).toBe(false)
})
