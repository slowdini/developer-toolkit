import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configDir, initRepo, writeConfig } from './helpers/bot.ts'
import { BOT_PLUGIN, DEV_TOOLS, MAINTAINER_TOOLS } from './helpers/plugins.ts'
import { createSandbox, type RunResult, type Sandbox } from './helpers/sandbox.ts'

const UPGRADE_SKILL = '`dtk-maintainer-tools:upgrade-toolkit`'
const RECORD = join('.github', 'developer-toolkit.json')

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

function runAntigravityHook(
  plugin: string,
  cwd: string,
  options: {
    input?: string
    processCwd?: string
    pluginRoot?: string
  } = {},
): Promise<RunResult> {
  const input =
    options.input ??
    JSON.stringify({
      conversationId: 'abc',
      workspacePaths: [cwd],
      hookEventName: 'SessionStart',
    })
  return sandbox.run([join(plugin, 'hooks', 'session-start'), '--harness', 'antigravity'], {
    cwd: options.processCwd ?? cwd,
    stdin: input,
    env: { PLUGIN_ROOT: options.pluginRoot ?? plugin },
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

function writeRecord(repo: string, text: string): void {
  mkdirSync(join(repo, '.github'), { recursive: true })
  writeFileSync(join(repo, RECORD), text)
}

function recordOf(...ids: string[]): string {
  return `${JSON.stringify({ upgrades_reviewed: ids }, null, 2)}\n`
}

function messageOf(result: RunResult): string {
  expect(result.code).toBe(0)
  return JSON.parse(result.stdout).injectSteps[0].systemMessage.systemMessage
}

describe('antigravity session-start hook', () => {
  test('uses PLUGIN_ROOT for the current link and upgrade steps when CLAUDE_PLUGIN_ROOT is unset', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    const customPlugin = pluginWithSteps('0001-first')
    writeRecord(repo, recordOf())

    const bot = await runAntigravityHook(BOT_PLUGIN, repo, { pluginRoot: customPlugin })
    expect(bot.code).toBe(0)
    expect(readlinkSync(join(configDir(sandbox), 'current'))).toBe(customPlugin)

    const maintainer = await runAntigravityHook(MAINTAINER_TOOLS, repo, {
      pluginRoot: customPlugin,
    })
    expect(messageOf(maintainer)).toContain(UPGRADE_SKILL)
  })

  test('resolves workspacePaths[0] from single-line or multi-line JSON when cwd is omitted', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })

    for (const input of [
      JSON.stringify({
        conversationId: 'abc',
        workspacePaths: [repo],
        hookEventName: 'SessionStart',
      }),
      JSON.stringify(
        { conversationId: 'abc', workspacePaths: [repo], hookEventName: 'SessionStart' },
        null,
        2,
      ),
    ]) {
      const result = await runAntigravityHook(BOT_PLUGIN, repo, { processCwd: sandbox.home, input })
      expect(messageOf(result)).toContain('test-bot[bot]')
    }
  })

  test('emits injectSteps with bot guidance and the sandbox reminder from the bot plugin, and the hints from the others', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    await commit(repo, 'feat: add support', 'fix: handle edge case')
    writeRecord(repo, recordOf())
    const steps = pluginWithSteps('0001-first')

    const bot = messageOf(await runAntigravityHook(BOT_PLUGIN, repo))
    expect(bot).toContain('test-bot[bot]')
    expect(bot).toContain('`dtk-dev-tools:open-pr`')
    expect(bot).toContain('`dtk-dev-tools:address-pr-feedback`')
    expect(bot).toContain('`dtk-dev-tools:watch-pr`')
    expect(bot).toContain(
      'run `git commit`, `git push` and `gh` unsandboxed unless `git config user.email` already ends in `[bot]@users.noreply.github.com`',
    )

    const dev = messageOf(await runAntigravityHook(DEV_TOOLS, repo))
    expect(dev).toContain('Conventional Commits')
    expect(dev).not.toContain('unsandboxed')

    const maintainer = messageOf(
      await runAntigravityHook(MAINTAINER_TOOLS, repo, { pluginRoot: steps }),
    )
    expect(maintainer).toContain(UPGRADE_SKILL)
    expect(maintainer).not.toContain('unsandboxed')
  })

  test('detects a wired Antigravity bot repository when repo-local user.email is human, and stays silent when unwired', async () => {
    writeConfig(sandbox)
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    const gitconfig = join(configDir(sandbox), 'bot.gitconfig')
    writeFileSync(
      gitconfig,
      '[user]\n\tname = test-bot[bot]\n\temail = 999+test-bot[bot]@users.noreply.github.com\n',
    )
    writeFileSync(
      join(configDir(sandbox), 'antigravity.env'),
      [
        'export GIT_CONFIG_COUNT=1',
        `export GIT_CONFIG_KEY_0='includeIf.hasconfig:remote.*.url:https://github.com/acme/**.path'`,
        `export GIT_CONFIG_VALUE_0='${gitconfig}'`,
        '',
      ].join('\n'),
    )

    const unwired = await runAntigravityHook(BOT_PLUGIN, repo)
    expect(unwired.code).toBe(0)
    expect(JSON.parse(unwired.stdout)).toEqual({})

    writeFileSync(
      join(sandbox.home, '.zshenv'),
      `if [ -n "\${ANTIGRAVITY_AGENT:-}" ]; then . "${join(configDir(sandbox), 'antigravity.env')}"; fi # developer-toolkit-antigravity\n`,
    )

    const wired = await runAntigravityHook(BOT_PLUGIN, repo)
    expect(messageOf(wired)).toContain('test-bot[bot]')
  })

  test('gives the Conventional Commits hint without the bot, and no sandbox reminder', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git')
    await commit(repo, 'feat: add support', 'fix: handle edge case')

    const message = messageOf(await runAntigravityHook(DEV_TOOLS, repo))

    expect(message).toContain('Conventional Commits')
    expect(message).not.toContain('[bot]')
    expect(message).not.toContain('unsandboxed')
  })

  test('prints an empty JSON object when silent', async () => {
    const repo = await initRepo(sandbox, 'https://github.com/acme/widgets.git', { asBot: true })
    const noConfig = await runAntigravityHook(BOT_PLUGIN, repo)
    expect(noConfig.code).toBe(0)
    expect(noConfig.stdout).toBe('{}\n')

    writeConfig(sandbox)
    const otherRepo = await initRepo(sandbox, 'https://github.com/elsewhere/thing.git', {
      name: 'other',
    })
    const nonBot = await runAntigravityHook(BOT_PLUGIN, otherRepo)
    expect(nonBot.code).toBe(0)
    expect(nonBot.stdout).toBe('{}\n')

    for (const plugin of [BOT_PLUGIN, DEV_TOOLS, MAINTAINER_TOOLS]) {
      for (const input of ['', 'not json', '{"workspacePaths": ["/does/not/exist"]}']) {
        const invalid = await runAntigravityHook(plugin, sandbox.home, { input })
        expect(invalid.code).toBe(0)
        expect(invalid.stdout).toBe('{}\n')
      }
    }
  })
})
