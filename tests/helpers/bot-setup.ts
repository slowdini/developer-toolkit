// Shared by the tests of bot-setup: running it, and the user's files it reads and edits.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT, configDir, SCRIPTS } from './bot.ts'
import type { RunResult, Sandbox } from './sandbox.ts'

export const BOT_SETUP = join(SCRIPTS, 'bot-setup')
export const MARKER = '# solo-developer-toolkit'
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
