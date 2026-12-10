// Shared by the tests of bot-setup: running it, and the user's files it reads and edits.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT, configDir } from './bot.ts'
import { BOT_SCRIPTS } from './plugins.ts'
import type { RunResult, Sandbox } from './sandbox.ts'

export const BOT_SETUP = join(BOT_SCRIPTS, 'bot-setup')
export const MARKER = '# solo-developer-toolkit'
export const AGY_MARKER = '# solo-developer-toolkit-antigravity'
export const CONFIGURE = ['configure', '--slug', BOT.slug, '--app-id', BOT.appId, '--owner', 'acme']

export function botSetup(
  sandbox: Sandbox,
  args: string[],
  env: Record<string, string> = {},
): Promise<RunResult> {
  return sandbox.run([BOT_SETUP, ...args], { env: { SHELL: '/bin/zsh', ...env } })
}

export function settingsPath(sandbox: Sandbox): string {
  return join(sandbox.home, '.claude', 'settings.json')
}

export function readSettings(sandbox: Sandbox): {
  env?: Record<string, string>
  [key: string]: unknown
} {
  return JSON.parse(readFileSync(settingsPath(sandbox), 'utf8'))
}

export function writeSettings(sandbox: Sandbox, value: unknown): void {
  mkdirSync(join(sandbox.home, '.claude'), { recursive: true })
  writeFileSync(settingsPath(sandbox), `${JSON.stringify(value, null, 2)}\n`)
}

export function profilePath(sandbox: Sandbox): string {
  return join(sandbox.home, '.zshrc')
}

export function zshenvPath(sandbox: Sandbox): string {
  return join(sandbox.home, '.zshenv')
}

export function antigravityEnvPath(sandbox: Sandbox): string {
  return join(configDir(sandbox), 'antigravity.env')
}

/** The git config key that includes bot.gitconfig in repositories of one owner. */
export function includeKey(owner: string): string {
  return `includeIf.hasconfig:remote.*.url:https://github.com/${owner}/**.path`
}

export function gitconfigPath(sandbox: Sandbox): string {
  return join(configDir(sandbox), 'bot.gitconfig')
}

/** The environment `bot-setup wire` gives Claude Code sessions, for one owner. */
export function wiringEnv(sandbox: Sandbox, owner: string): Record<string, string> {
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: includeKey(owner),
    GIT_CONFIG_VALUE_0: gitconfigPath(sandbox),
  }
}

/** Where the profile's gh function looks for the shim. */
export function shimPath(sandbox: Sandbox): string {
  return join(configDir(sandbox), 'current', 'scripts', 'shims', 'gh')
}

/**
 * The profile line an earlier version wrote. Both put the shim on PATH, and Claude Code
 * takes a session's PATH from its own process, never from the profile.
 */
export function earlierShimLine(sandbox: Sandbox, version: string): string {
  const shims = join(configDir(sandbox), 'current', 'scripts', 'shims')
  const note = `${MARKER}: gh acts as the bot in bot repositories`
  if (version === '0.1.0') {
    return `if [ -n "\${CLAUDECODE:-}" ]; then PATH="${shims}:$PATH"; fi ${note}`
  }
  return `PATH="${shims}:$PATH" ${note}`
}

/**
 * The gh function as it stands in the snapshot Claude Code builds from the profile. A
 * zsh snapshot holds what `typeset -f` prints. A bash one holds the definition on a
 * single line, quoted for `eval`.
 */
export function ghFunctionInSnapshotOf(shell: 'zsh' | 'bash', shim: string): string {
  if (shell === 'zsh') {
    return `gh () {\n\tif [ -x "${shim}" ]\n\tthen\n\t\t"${shim}" "$@"\n\telse\n\t\tcommand gh "$@"\n\tfi\n}\n`
  }
  return `eval $'gh () \\n{ \\n    if [ -x "${shim}" ]; then\\n        "${shim}" "$@";\\n    else\\n        command gh "$@";\\n    fi\\n}' > /dev/null 2>&1\n`
}

export function backups(dir: string, name: string): string[] {
  return readdirSync(dir).filter((entry) => entry.startsWith(`${name}.sdt-backup-`))
}

export function legacyDir(sandbox: Sandbox): string {
  return join(sandbox.home, '.claude', 'github-bot')
}

/** An older ~/.claude/github-bot install: its folder, its git include and its profile lines. */
export function writeLegacyInstall(sandbox: Sandbox): void {
  mkdirSync(legacyDir(sandbox), { recursive: true })
  writeFileSync(
    join(legacyDir(sandbox), 'config'),
    [
      '# Settings for github-bot. Sourced by the github-bot script.',
      'APP_SLUG=old-bot',
      'APP_ID=777',
      'BOT_USER_ID=888',
      'KEYCHAIN_SERVICE=claude-github-bot',
      '',
    ].join('\n'),
  )
  writeFileSync(join(legacyDir(sandbox), 'bot.gitconfig'), '[user]\n\tname = old-bot[bot]\n')
  writeSettings(sandbox, {
    model: 'opus',
    env: {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: includeKey('acme'),
      GIT_CONFIG_VALUE_0: join(legacyDir(sandbox), 'bot.gitconfig'),
    },
  })
  writeFileSync(
    profilePath(sandbox),
    [
      'export EDITOR=vim',
      '',
      '# Claude Code sessions: gh uses the old-bot bot in bot repos (~/.claude/github-bot/README.md)',
      '[[ -f ~/.claude/github-bot/shell.zsh ]] && source ~/.claude/github-bot/shell.zsh',
      '',
    ].join('\n'),
  )
}
