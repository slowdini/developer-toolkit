// Shared setup for tests of the bot scripts: a configured bot, a private key behind a
// stubbed Keychain, and a stubbed GitHub API.

import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Sandbox } from './sandbox.ts'

export const PLUGIN = join(import.meta.dir, '..', '..', 'plugin')
export const SCRIPTS = join(PLUGIN, 'scripts')

export const BOT = {
  slug: 'test-bot',
  appId: '12345',
  userId: '999',
  service: 'test-service',
  email: '999+test-bot[bot]@users.noreply.github.com',
  token: 'ghs_testtoken',
}

// One key for the whole run: generating a 2048-bit key takes a noticeable moment.
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})
export const PRIVATE_KEY_PEM = privateKey

export function configDir(sandbox: Sandbox): string {
  return join(sandbox.home, '.config', 'solo-developer-toolkit')
}

export function keyFile(sandbox: Sandbox): string {
  return join(sandbox.root, 'keychain-value')
}

export function writeConfig(sandbox: Sandbox, overrides: Record<string, string> = {}): void {
  const values: Record<string, string> = {
    APP_SLUG: BOT.slug,
    APP_ID: BOT.appId,
    BOT_USER_ID: BOT.userId,
    KEYCHAIN_SERVICE: BOT.service,
    OWNERS: '"acme"',
    ...overrides,
  }
  mkdirSync(configDir(sandbox), { recursive: true })
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`)
  writeFileSync(join(configDir(sandbox), 'config'), `${lines.join('\n')}\n`)
}

/** A Keychain that holds whatever is in keyFile(), and stores what add-generic-password is given. */
export function stubKeychain(sandbox: Sandbox, options: { withKey?: boolean } = {}): void {
  const file = keyFile(sandbox)
  if (options.withKey ?? true) {
    writeFileSync(file, `${Buffer.from(PRIVATE_KEY_PEM).toString('base64')}\n`)
  }
  sandbox.stub(
    'security',
    `case "$1" in
  find-generic-password)
    [ -f '${file}' ] || exit 44
    for arg in "$@"; do [ "$arg" = -w ] && cat '${file}'; done
    exit 0 ;;
  add-generic-password)
    while [ $# -gt 0 ]; do
      if [ "$1" = -w ]; then printf '%s\\n' "$2" > '${file}'; fi
      shift
    done
    exit 0 ;;
esac
exit 1`,
  )
}

/** A GitHub API where the App is installed on every repository and tokens are always issued. */
export function stubGitHubApi(sandbox: Sandbox, options: { installed?: boolean } = {}): void {
  const installation = (options.installed ?? true) ? `echo '{"id":77}'` : 'exit 22'
  sandbox.stub(
    'curl',
    `for arg in "$@"; do url=$arg; done
case "$url" in
  */repos/*/installation) ${installation} ;;
  */app/installations/77/access_tokens) echo '{"token":"${BOT.token}"}' ;;
  */app) echo '{"slug":"${BOT.slug}","permissions":{"contents":"write","pull_requests":"write"}}' ;;
  *) echo "curl stub: unexpected url $url" >&2; exit 22 ;;
esac`,
  )
}

export function setUpBot(sandbox: Sandbox): void {
  writeConfig(sandbox)
  stubKeychain(sandbox)
  stubGitHubApi(sandbox)
}

/** A git repository with an origin remote. With `asBot`, it commits as the bot. */
export async function initRepo(
  sandbox: Sandbox,
  remote: string,
  options: { asBot?: boolean; name?: string } = {},
): Promise<string> {
  const dir = join(sandbox.home, options.name ?? 'repo')
  const commands = [
    ['git', 'init', '-q', '-b', 'main', dir],
    ['git', '-C', dir, 'remote', 'add', 'origin', remote],
    ['git', '-C', dir, 'config', 'user.name', options.asBot ? `${BOT.slug}[bot]` : 'A Human'],
    ['git', '-C', dir, 'config', 'user.email', options.asBot ? BOT.email : 'human@example.com'],
  ]
  for (const command of commands) {
    const result = await sandbox.run(command)
    if (result.code !== 0) throw new Error(`${command.join(' ')} failed: ${result.stderr}`)
  }
  return dir
}
