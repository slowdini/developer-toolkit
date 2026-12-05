import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configDir, initRepo, PLUGIN, writeConfig } from './helpers/bot.ts'
import { createSandbox, type RunResult, type Sandbox } from './helpers/sandbox.ts'

const HOOK = join(PLUGIN, 'hooks', 'session-start')

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

function runHook(
  cwd: string,
  options: { input?: string; processCwd?: string; pluginRoot?: string | null } = {},
): Promise<RunResult> {
  const input =
    options.input ??
    JSON.stringify({ session_id: 'abc', cwd, hook_event_name: 'SessionStart', source: 'startup' })
  const pluginRoot = options.pluginRoot === undefined ? PLUGIN : options.pluginRoot
  return sandbox.run([HOOK], {
    cwd: options.processCwd ?? cwd,
    stdin: input,
    env: pluginRoot === null ? {} : { CLAUDE_PLUGIN_ROOT: pluginRoot },
  })
}

async function git(repo: string, ...args: string[]): Promise<void> {
  const result = await sandbox.run(['git', '-C', repo, ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
}

async function commit(repo: string, ...subjects: string[]): Promise<void> {
  for (const subject of subjects) {
    await git(repo, 'commit', '-q', '--allow-empty', '-m', subject)
  }
}

async function contextIn(repo: string): Promise<string> {
  const result = await runHook(repo)
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout).hookSpecificOutput.additionalContext
}

test('names the pull request skills in a repository that commits as the bot', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await runHook(repo)

  expect(result.code).toBe(0)
  const output = JSON.parse(result.stdout)
  expect(output.hookSpecificOutput.hookEventName).toBe('SessionStart')
  const context: string = output.hookSpecificOutput.additionalContext
  expect(context).toContain('test-bot[bot]')
  expect(context).toContain('`solo-developer-toolkit:open-pr`')
  expect(context).toContain('`solo-developer-toolkit:address-pr-feedback`')
  expect(context).toContain("desktop app's own pull request")
  // The skill decides when auto-merge is safe, so the hook doesn't hand out the command.
  expect(context).not.toContain('gh pr merge')
  // The repository has no commits yet, so there is no convention to name.
  expect(context).not.toContain('Conventional Commits')
  expect(context.length).toBeLessThan(700)
})

test('says to write Conventional Commits where most recent commits follow them', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
  await commit(
    repo,
    'Start',
    'feat: add the parser',
    'fix(parser): keep the last line',
    'feat!: drop the old flags',
    'chore(deps): bump actions/checkout from 6 to 7',
  )

  const context = await contextIn(repo)

  expect(context).toContain('Conventional Commits')
  expect(context).toContain('`solo-developer-toolkit:open-pr`')
  expect(context.length).toBeLessThan(700)
})

test('says nothing about commit messages where half the recent commits or fewer follow the convention', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
  await commit(repo, 'Start', 'Add the parser', 'fix: keep the last line', 'feat: read stdin')

  expect(await contextIn(repo)).not.toContain('Conventional Commits')
})

test('does not take the name of an area before a colon for a Conventional Commits type', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
  await commit(repo, 'hooks: say less', 'parser: keep the last line', 'net: retry once')

  expect(await contextIn(repo)).not.toContain('Conventional Commits')
})

test('leaves merge commits out of the count', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
  await commit(repo, 'Start', 'Add the parser', 'Keep the last line')
  // Four of the seven commits follow the convention, and four of the eleven with the merges.
  for (const number of [1, 2, 3, 4]) {
    await git(repo, 'switch', '-q', '-c', `work-${number}`)
    await commit(repo, `fix: repair case ${number}`)
    await git(repo, 'switch', '-q', 'main')
    const subject = `Merge pull request #${number} from acme/work-${number}`
    await git(repo, 'merge', '-q', '--no-ff', '-m', subject, `work-${number}`)
  }

  expect(await contextIn(repo)).toContain('Conventional Commits')
})

test('goes by the recent commits, not by the whole history', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
  const older = Array.from({ length: 25 }, (_, index) => `Change part ${index}`)
  const newer = Array.from({ length: 12 }, (_, index) => `feat: add part ${index}`)
  await commit(repo, ...older, ...newer)

  expect(await contextIn(repo)).toContain('Conventional Commits')
})

test('still prints valid JSON when the config folder has a quote and a backslash in its name', async () => {
  const odd = join(sandbox.root, 'odd "dir\\')
  mkdirSync(odd, { recursive: true })
  writeFileSync(join(odd, 'config'), 'APP_SLUG=test-bot\n')
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await sandbox.run([HOOK], {
    cwd: repo,
    stdin: JSON.stringify({ cwd: repo }),
    env: { SDT_CONFIG_DIR: odd },
  })

  expect(result.code).toBe(0)
  const context: string = JSON.parse(result.stdout).hookSpecificOutput.additionalContext
  expect(context).toContain('test-bot[bot]')
})

test('uses the session directory from its input, not the directory it runs in', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await runHook(repo, { processCwd: sandbox.home })

  expect(JSON.parse(result.stdout).hookSpecificOutput.additionalContext).toContain('test-bot[bot]')
})

test('says nothing in a repository that commits as someone else', async () => {
  writeConfig(sandbox)
  const repo = await initRepo(sandbox, 'https://github.com/elsewhere/thing.git')

  const result = await runHook(repo)

  expect(result.code).toBe(0)
  expect(result.stdout).toBe('')
})

test('says nothing and creates nothing when the bot is not set up', async () => {
  const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

  const result = await runHook(repo)

  expect(result.code).toBe(0)
  expect(result.stdout).toBe('')
  expect(existsSync(configDir(sandbox))).toBe(false)
})

test('points the current link at the plugin that is running', async () => {
  writeConfig(sandbox)
  const stale = join(sandbox.root, 'older-version')
  mkdirSync(stale)
  symlinkSync(stale, join(configDir(sandbox), 'current'))

  await runHook(sandbox.home)

  expect(readlinkSync(join(configDir(sandbox), 'current'))).toBe(PLUGIN)
  expect(existsSync(join(stale, 'plugin'))).toBe(false)
})

test('leaves the current link alone when it does not know where the plugin is', async () => {
  writeConfig(sandbox)

  const result = await runHook(sandbox.home, { pluginRoot: null })

  expect(result.code).toBe(0)
  expect(existsSync(join(configDir(sandbox), 'current'))).toBe(false)
})

test('never fails a session start, whatever its input', async () => {
  writeConfig(sandbox)

  for (const input of ['', 'not json', '{"cwd": "/does/not/exist"}']) {
    const result = await runHook(sandbox.home, { input })
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
  }
})
