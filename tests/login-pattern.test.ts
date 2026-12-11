import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { initRepo } from './helpers/bot.ts'
import { REPO } from './helpers/github.ts'
import { DEV_SCRIPTS } from './helpers/plugins.ts'
import { PR_WATCH } from './helpers/pr-watch.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

// pr-policy checks agent-pr.quietLogin and pr-watch checks --quiet-login against the same
// login pattern, from lib/login.sh. These tests hold both scripts to it.

const PR_POLICY = join(DEV_SCRIPTS, 'pr-policy')
const REMOTE = 'https://github.com/acme/widgets.git'

const NOT_LOGINS = ['not a login', '-leading-dash', 'review[bot]extra', '[bot]', 'name/with/slash']
const LOGINS = ['octocat', 'vercel[bot]', 'a-b_c', 'X1']

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('the GitHub login pattern', () => {
  test.each(NOT_LOGINS)('pr-policy leaves %s out of quiet logins', async (login) => {
    const repo = await initRepo(sandbox, REMOTE)
    // git config reads a value that starts with a dash as an option, so write the entry directly.
    appendFileSync(join(repo, '.git', 'config'), `[agent-pr]\n\tquietLogin = ${login}\n`)

    const result = await sandbox.run([PR_POLICY], { cwd: repo })
    expect(result.code).toBe(0)
    const policy = JSON.parse(result.stdout)
    expect(policy.quiet_logins).toEqual([])
    const warning = policy.warnings.find((line: string) => line.includes(login))
    expect(warning).toContain("isn't a GitHub login")
  })

  test.each(NOT_LOGINS)('pr-watch refuses %s as --quiet-login', async (login) => {
    const result = await sandbox.run([PR_WATCH, '--repo', REPO, '--quiet-login', login, '41'])

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('takes a GitHub login')
  })

  test.each(LOGINS)('pr-policy accepts %s as a quiet login', async (login) => {
    const repo = await initRepo(sandbox, REMOTE)
    const set = await sandbox.run([
      'git',
      '-C',
      repo,
      'config',
      '--add',
      'agent-pr.quietLogin',
      login,
    ])
    expect(set.code).toBe(0)

    const result = await sandbox.run([PR_POLICY], { cwd: repo })
    expect(result.code).toBe(0)
    const policy = JSON.parse(result.stdout)
    expect(policy.quiet_logins).toEqual([login])
    expect(policy.warnings).toEqual([])
  })
})
