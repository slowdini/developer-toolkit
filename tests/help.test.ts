import { afterEach, beforeEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { SCRIPTS } from './helpers/bot.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const PROGRAMS = [
  'bot-setup',
  'branch-cleanup',
  'github-bot',
  'pr-policy',
  'pr-watch',
  'release-check',
  'release-dispatch',
  'repo-apply',
  'repo-audit',
  'upgrade-check',
]

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

// Nothing is set up and gh fails in the sandbox, so a program that did more than print
// its usage would fail here.
test.each(PROGRAMS)('%s --help prints how to call it and does nothing else', async (program) => {
  const result = await sandbox.run([join(SCRIPTS, program), '--help'])

  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  expect(result.stdout.startsWith(`${program}: `)).toBe(true)
  expect(result.stdout).toContain(`  ${program} `)
})
