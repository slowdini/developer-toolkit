import { afterEach, beforeEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { BOT_SCRIPTS, DEV_SCRIPTS, MAINTAINER_SCRIPTS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

// Each program, and the scripts folder of the plugin it comes with.
const PROGRAMS: Record<string, string> = {
  'bot-setup': BOT_SCRIPTS,
  'branch-cleanup': DEV_SCRIPTS,
  'github-bot': BOT_SCRIPTS,
  'merge-check': DEV_SCRIPTS,
  'pr-open': DEV_SCRIPTS,
  'pr-policy': DEV_SCRIPTS,
  'pr-watch': DEV_SCRIPTS,
  'release-check': MAINTAINER_SCRIPTS,
  'release-dispatch': MAINTAINER_SCRIPTS,
  'release-watch': MAINTAINER_SCRIPTS,
  'repo-apply': MAINTAINER_SCRIPTS,
  'repo-audit': MAINTAINER_SCRIPTS,
  'upgrade-check': MAINTAINER_SCRIPTS,
}

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

// Nothing is set up and gh fails in the sandbox, so a program that did more than print
// its usage would fail here.
test.each(Object.keys(PROGRAMS))(
  '%s --help prints how to call it and does nothing else',
  async (program) => {
    const result = await sandbox.run([join(PROGRAMS[program] ?? '', program), '--help'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout.startsWith(`${program}: `)).toBe(true)
    expect(result.stdout).toContain(`  ${program} `)
  },
)
