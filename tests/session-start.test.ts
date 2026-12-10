import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configDir, initRepo, writeConfig } from './helpers/bot.ts'
import { BOT_PLUGIN, DEV_TOOLS, MAINTAINER_TOOLS } from './helpers/plugins.ts'
import { createSandbox, type RunResult, type Sandbox } from './helpers/sandbox.ts'

// Each plugin runs the same hook with the parts it ships: the bot's context in dtk-bot,
// the Conventional Commits hint in dtk-dev-tools, pending upgrade steps in
// dtk-maintainer-tools.
const PLUGINS = [BOT_PLUGIN, DEV_TOOLS, MAINTAINER_TOOLS]

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

function hookOf(plugin: string): string {
  return join(plugin, 'hooks', 'session-start')
}

function runHook(
  plugin: string,
  cwd: string,
  options: { input?: string; processCwd?: string; pluginRoot?: string | null } = {},
): Promise<RunResult> {
  const input =
    options.input ??
    JSON.stringify({ session_id: 'abc', cwd, hook_event_name: 'SessionStart', source: 'startup' })
  const pluginRoot = options.pluginRoot === undefined ? plugin : options.pluginRoot
  return sandbox.run([hookOf(plugin)], {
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

/** What the plugin's hook adds to the session in `repo`: empty when it says nothing. */
async function contextIn(plugin: string, repo: string, pluginRoot?: string): Promise<string> {
  const result = await runHook(plugin, repo, { pluginRoot })
  expect(result.code).toBe(0)
  if (result.stdout === '') return ''
  return JSON.parse(result.stdout).hookSpecificOutput.additionalContext
}

const UPGRADE_SKILL = '`dtk-maintainer-tools:upgrade-toolkit`'
const RECORD = join('.github', 'developer-toolkit.json')
// The record's name before 0.4.0, when the toolkit was solo-developer-toolkit.
const FORMER_RECORD = join('.github', 'solo-developer-toolkit.json')

/** A plugin folder whose only content is the upgrade steps `ids` name. */
function pluginWithSteps(...ids: string[]): string {
  const plugin = join(sandbox.root, 'plugin-with-steps')
  mkdirSync(join(plugin, 'upgrades'), { recursive: true })
  for (const id of ids) {
    writeFileSync(
      join(plugin, 'upgrades', `${id}.md`),
      '---\ntitle: A step\noptional: false\n---\n',
    )
  }
  return plugin
}

/** Writes the record of reviewed upgrade steps into the working tree of `repo`. */
function writeRecord(repo: string, text: string): void {
  mkdirSync(join(repo, '.github'), { recursive: true })
  writeFileSync(join(repo, RECORD), text)
}

function recordOf(...ids: string[]): string {
  return `${JSON.stringify({ upgrades_reviewed: ids }, null, 2)}\n`
}

describe('the bot plugin', () => {
  test('names the pull request skills in a repository that commits as the bot', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

    const result = await runHook(BOT_PLUGIN, repo)

    expect(result.code).toBe(0)
    const output = JSON.parse(result.stdout)
    expect(output.hookSpecificOutput.hookEventName).toBe('SessionStart')
    const context: string = output.hookSpecificOutput.additionalContext
    expect(context).toContain('test-bot[bot]')
    expect(context).toContain('`dtk-dev-tools:open-pr`')
    expect(context).toContain('`dtk-dev-tools:address-pr-feedback`')
    expect(context).toContain("desktop app's own pull request")
    // The skill decides when auto-merge is safe, so the hook doesn't hand out the command.
    expect(context).not.toContain('gh pr merge')
  })

  test('says nothing about commit messages or upgrades, which other plugins cover', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    await commit(repo, 'feat: add the parser', 'fix: keep the last line')
    writeRecord(repo, recordOf())

    const context = await contextIn(BOT_PLUGIN, repo, pluginWithSteps('0001-first'))

    expect(context).toContain('test-bot[bot]')
    expect(context).not.toContain('Conventional Commits')
    expect(context).not.toContain(UPGRADE_SKILL)
  })

  test('still prints valid JSON when the config folder has a quote and a backslash in its name', async () => {
    const odd = join(sandbox.root, 'odd "dir\\')
    mkdirSync(odd, { recursive: true })
    writeFileSync(join(odd, 'config'), 'APP_SLUG=test-bot\n')
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

    const result = await sandbox.run([hookOf(BOT_PLUGIN)], {
      cwd: repo,
      stdin: JSON.stringify({ cwd: repo }),
      env: { DTK_CONFIG_DIR: odd },
    })

    expect(result.code).toBe(0)
    const context: string = JSON.parse(result.stdout).hookSpecificOutput.additionalContext
    expect(context).toContain('test-bot[bot]')
  })

  test('uses the session directory from its input, not the directory it runs in', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

    const result = await runHook(BOT_PLUGIN, repo, { processCwd: sandbox.home })

    expect(JSON.parse(result.stdout).hookSpecificOutput.additionalContext).toContain(
      'test-bot[bot]',
    )
  })

  test('says nothing in a repository that commits as someone else', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/elsewhere/thing.git')
    await commit(repo, 'feat: add the parser', 'fix: keep the last line')

    const result = await runHook(BOT_PLUGIN, repo)

    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
  })

  test('says nothing and creates nothing when the bot is not set up', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

    const result = await runHook(BOT_PLUGIN, repo)

    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
    expect(existsSync(configDir(sandbox))).toBe(false)
  })

  test('points the current link at the plugin that is running', async () => {
    writeConfig(sandbox)
    const stale = join(sandbox.root, 'older-version')
    mkdirSync(stale)
    symlinkSync(stale, join(configDir(sandbox), 'current'))

    await runHook(BOT_PLUGIN, sandbox.home)

    expect(readlinkSync(join(configDir(sandbox), 'current'))).toBe(BOT_PLUGIN)
    expect(existsSync(join(stale, 'plugin'))).toBe(false)
  })

  test('leaves the current link alone when it does not know where the plugin is', async () => {
    writeConfig(sandbox)

    const result = await runHook(BOT_PLUGIN, sandbox.home, { pluginRoot: null })

    expect(result.code).toBe(0)
    expect(existsSync(join(configDir(sandbox), 'current'))).toBe(false)
  })
})

describe('the dev tools plugin', () => {
  test('says to write Conventional Commits where most recent commits follow them', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    await commit(
      repo,
      'Start',
      'feat: add the parser',
      'fix(parser): keep the last line',
      'feat!: drop the old flags',
      'chore(deps): bump actions/checkout from 6 to 7',
    )

    const context = await contextIn(DEV_TOOLS, repo)

    expect(context).toContain('Conventional Commits')
    expect(context).not.toContain('[bot]')
    expect(existsSync(configDir(sandbox))).toBe(false)
  })

  test('says only the commit hint in a repository that commits as the bot', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    await commit(repo, 'feat: add the parser', 'fix: keep the last line')
    writeRecord(repo, recordOf())

    const context = await contextIn(DEV_TOOLS, repo, pluginWithSteps('0001-first'))

    expect(context).toContain('Conventional Commits')
    expect(context).not.toContain('test-bot[bot]')
    expect(context).not.toContain(UPGRADE_SKILL)
    // The current link is the bot plugin's to keep.
    expect(existsSync(join(configDir(sandbox), 'current'))).toBe(false)
  })

  test('says nothing in a repository without commits', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')

    const result = await runHook(DEV_TOOLS, repo)

    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
  })

  test('says nothing about commit messages where half the recent commits or fewer follow the convention', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    await commit(repo, 'Start', 'Add the parser', 'fix: keep the last line', 'feat: read stdin')

    expect(await contextIn(DEV_TOOLS, repo)).toBe('')
  })

  test('does not take the name of an area before a colon for a Conventional Commits type', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    await commit(repo, 'hooks: say less', 'parser: keep the last line', 'net: retry once')

    expect(await contextIn(DEV_TOOLS, repo)).toBe('')
  })

  test('leaves merge commits out of the count', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    await commit(repo, 'Start', 'Add the parser', 'Keep the last line')
    // Four of the seven commits follow the convention, and four of the eleven with the merges.
    for (const number of [1, 2, 3, 4]) {
      await git(repo, 'switch', '-q', '-c', `work-${number}`)
      await commit(repo, `fix: repair case ${number}`)
      await git(repo, 'switch', '-q', 'main')
      const subject = `Merge pull request #${number} from acme/work-${number}`
      await git(repo, 'merge', '-q', '--no-ff', '-m', subject, `work-${number}`)
    }

    expect(await contextIn(DEV_TOOLS, repo)).toContain('Conventional Commits')
  })

  test('goes by the recent commits, not by the whole history', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    const older = Array.from({ length: 25 }, (_, index) => `Change part ${index}`)
    const newer = Array.from({ length: 12 }, (_, index) => `feat: add part ${index}`)
    await commit(repo, ...older, ...newer)

    expect(await contextIn(DEV_TOOLS, repo)).toContain('Conventional Commits')
  })
})

describe('the maintainer tools plugin', () => {
  test('names the upgrade skill where the plugin has a step the record lacks', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    writeRecord(repo, recordOf('0001-first'))

    const context = await contextIn(
      MAINTAINER_TOOLS,
      repo,
      pluginWithSteps('0001-first', '0002-second'),
    )

    expect(context).toContain(UPGRADE_SKILL)
    expect(context).not.toContain('[bot]')
  })

  test('says only the upgrade hint in a repository that commits as the bot', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    await commit(repo, 'feat: add the parser', 'fix: keep the last line')
    writeRecord(repo, recordOf())

    const context = await contextIn(MAINTAINER_TOOLS, repo, pluginWithSteps('0001-first'))

    expect(context).toContain(UPGRADE_SKILL)
    expect(context).not.toContain('test-bot[bot]')
    expect(context).not.toContain('Conventional Commits')
  })

  test('says nothing about upgrades once the record names every step', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    writeRecord(repo, recordOf('0001-first', '0002-second'))

    const context = await contextIn(
      MAINTAINER_TOOLS,
      repo,
      pluginWithSteps('0001-first', '0002-second'),
    )

    expect(context).toBe('')
  })

  test('names the upgrade skill in a repository that took up Conventional Commits after its first upgrade', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    // Its first upgrade, with 0.3.0: the commits followed no convention, so the step for
    // the version commit's message didn't apply, and the record names it all the same.
    await commit(repo, 'Start', 'Add the parser', 'Keep the last line')
    writeRecord(repo, recordOf('0001-release-commit-message'))
    await git(repo, 'add', '-A')
    await commit(repo, 'Record the upgrade')
    // Since then it has taken up the convention.
    await commit(repo, ...Array.from({ length: 12 }, (_, index) => `feat: add part ${index}`))

    // The plugin as it ships, with the step that replaced that one.
    expect(await contextIn(MAINTAINER_TOOLS, repo)).toContain(UPGRADE_SKILL)
  })

  test('tells two steps that share a number apart', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    writeRecord(repo, recordOf('0004-hotfix'))

    const context = await contextIn(
      MAINTAINER_TOOLS,
      repo,
      pluginWithSteps('0004-from-dev', '0004-hotfix'),
    )

    expect(context).toContain(UPGRADE_SKILL)
  })

  test('reads the record by its name from before 0.4.0, where it still has that name', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    mkdirSync(join(repo, '.github'), { recursive: true })
    writeFileSync(join(repo, FORMER_RECORD), recordOf('0001-first'))
    const steps = pluginWithSteps('0001-first', '0002-second')

    expect(await contextIn(MAINTAINER_TOOLS, repo, steps)).toContain(UPGRADE_SKILL)

    writeFileSync(join(repo, FORMER_RECORD), recordOf('0001-first', '0002-second'))

    expect(await contextIn(MAINTAINER_TOOLS, repo, steps)).toBe('')
  })

  test('names the upgrade skill where the record has its name from before 0.4.0 on the default branch', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    mkdirSync(join(repo, '.github'), { recursive: true })
    // Every step the plugin shipped before the one that renames the record.
    writeFileSync(
      join(repo, FORMER_RECORD),
      recordOf('0001-release-commit-message', '0002-version-commit-message'),
    )
    await git(repo, 'add', '-A')
    await commit(repo, 'Record the upgrade')
    await git(repo, 'update-ref', 'refs/remotes/origin/main', 'main')
    await git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    await git(repo, 'rm', '-q', FORMER_RECORD)

    // The plugin as it ships, with the step that renames the record.
    expect(await contextIn(MAINTAINER_TOOLS, repo)).toContain(UPGRADE_SKILL)
  })

  test('says nothing about upgrades in a repository that keeps no record', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')

    expect(await contextIn(MAINTAINER_TOOLS, repo, pluginWithSteps('0001-first'))).toBe('')
  })

  test('says nothing about upgrades when the file is not a record', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    writeRecord(repo, 'something else "entirely"\\ \n')

    const result = await runHook(MAINTAINER_TOOLS, repo, {
      pluginRoot: pluginWithSteps('0001-first'),
    })

    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
  })

  test('says nothing about upgrades for a plugin that has no steps', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    writeRecord(repo, recordOf())

    expect(await contextIn(MAINTAINER_TOOLS, repo, pluginWithSteps())).toBe('')
  })

  test('counts a step the default branch records, on a branch that is older than the record', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    writeRecord(repo, recordOf('0001-first'))
    await git(repo, 'add', '-A')
    await commit(repo, 'Record the first upgrade')
    await git(repo, 'switch', '-q', '-c', 'older-work')
    await git(repo, 'switch', '-q', 'main')
    writeRecord(repo, recordOf('0001-first', '0002-second'))
    await git(repo, 'add', '-A')
    await commit(repo, 'Record the second upgrade')
    // The default branch as a fetch leaves it, without a network.
    await git(repo, 'update-ref', 'refs/remotes/origin/main', 'main')
    await git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    await git(repo, 'switch', '-q', 'older-work')

    const context = await contextIn(
      MAINTAINER_TOOLS,
      repo,
      pluginWithSteps('0001-first', '0002-second'),
    )

    expect(context).toBe('')
  })

  test('counts a step the working tree records before the default branch does', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    writeRecord(repo, recordOf('0001-first'))
    await git(repo, 'add', '-A')
    await commit(repo, 'Record the first upgrade')
    await git(repo, 'update-ref', 'refs/remotes/origin/main', 'main')
    await git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    await git(repo, 'switch', '-q', '-c', 'toolkit-upgrade')
    writeRecord(repo, recordOf('0001-first', '0002-second'))

    const context = await contextIn(
      MAINTAINER_TOOLS,
      repo,
      pluginWithSteps('0001-first', '0002-second'),
    )

    expect(context).toBe('')
  })
})

describe('the three plugins together', () => {
  test('keep the longest context they can print together under 700 characters', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    await commit(repo, 'feat: add the parser', 'fix: keep the last line')
    writeRecord(repo, recordOf())
    const steps = pluginWithSteps('0001-first')

    const contexts = [
      await contextIn(BOT_PLUGIN, repo),
      await contextIn(DEV_TOOLS, repo),
      await contextIn(MAINTAINER_TOOLS, repo, steps),
    ]

    expect(contexts[0]).toContain('test-bot[bot]')
    expect(contexts[1]).toContain('Conventional Commits')
    expect(contexts[2]).toContain(UPGRADE_SKILL)
    expect(contexts.join(' ').length).toBeLessThan(700)
  })

  test('never fail a session start, whatever their input', async () => {
    writeConfig(sandbox)

    for (const plugin of PLUGINS) {
      for (const input of ['', 'not json', '{"cwd": "/does/not/exist"}']) {
        const result = await runHook(plugin, sandbox.home, { input })
        expect(result.code).toBe(0)
        expect(result.stdout).toBe('')
      }
    }
  })
})
