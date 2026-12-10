// A throwaway HOME plus a directory of stub programs that comes first on PATH.
// Scripts under test run for real; only the programs that would reach the
// network or the Keychain are replaced, and they fail until a test stubs them.

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Subprocess } from 'bun'

const SYSTEM_PATH = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']
const DENIED_BY_DEFAULT = ['gh', 'curl', 'security']
const FIELD = '\x1f'
const RECORD = '\x1e'

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

export interface RunOptions {
  cwd?: string
  env?: Record<string, string>
  stdin?: string
}

export interface Sandbox {
  root: string
  home: string
  bin: string
  /** Replace a program with a bash snippet. The snippet sees the call's arguments and stdin. */
  stub(name: string, handler: string): void
  /** The argument list of every call made to a stubbed program, oldest first. */
  calls(name: string): string[][]
  run(command: string[], options?: RunOptions): Promise<RunResult>
  /** Like run, but returns the running process, for a program a test has to talk to. */
  spawn(command: string[], options?: RunOptions): Subprocess<'ignore' | Uint8Array, 'pipe', 'pipe'>
  cleanup(): void
}

export function createSandbox(): Sandbox {
  // realpath, because macOS reports /var/... while processes see /private/var/...
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dtk-test-')))
  const home = join(root, 'home')
  const bin = join(root, 'bin')
  const callLog = join(root, 'calls')
  const temp = join(root, 'tmp')
  for (const dir of [home, bin, callLog, temp]) mkdirSync(dir, { recursive: true })

  const path = [bin, ...SYSTEM_PATH]

  function stub(name: string, handler: string): void {
    const file = join(bin, name)
    const log = join(callLog, `${name}.log`)
    const script = [
      '#!/bin/bash',
      `{ for arg in "$@"; do printf '%s\\037' "$arg"; done; printf '\\036'; } >> '${log}'`,
      handler,
      '',
    ].join('\n')
    writeFileSync(file, script)
    chmodSync(file, 0o755)
  }

  function calls(name: string): string[][] {
    const log = join(callLog, `${name}.log`)
    if (!existsSync(log)) return []
    return readFileSync(log, 'utf8')
      .split(RECORD)
      .slice(0, -1)
      .map((record) => (record === '' ? [] : record.split(FIELD).slice(0, -1)))
  }

  function resolve(program: string): string {
    if (program.includes('/')) return program
    for (const dir of path) {
      const candidate = join(dir, program)
      if (existsSync(candidate)) return candidate
    }
    throw new Error(`${program} is not on the sandbox PATH`)
  }

  function spawn(command: string[], options: RunOptions = {}) {
    const [program, ...args] = command
    if (program === undefined) throw new Error('spawn needs a command')
    return Bun.spawn([resolve(program), ...args], {
      cwd: options.cwd ?? home,
      // Nothing is inherited, so this session's git identity and tokens can't leak in.
      env: {
        PATH: path.join(':'),
        HOME: home,
        XDG_CONFIG_HOME: join(home, '.config'),
        TMPDIR: temp,
        GIT_CONFIG_NOSYSTEM: '1',
        // The Keychain code path runs against the stub on every platform, CI's Linux included.
        DTK_KEYSTORE: 'keychain',
        ...options.env,
      },
      stdin: options.stdin === undefined ? 'ignore' : new TextEncoder().encode(options.stdin),
      stdout: 'pipe',
      stderr: 'pipe',
    })
  }

  async function run(command: string[], options: RunOptions = {}): Promise<RunResult> {
    const child = spawn(command, options)
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { code, stdout, stderr }
  }

  for (const name of DENIED_BY_DEFAULT) {
    stub(name, `echo "unexpected call: ${name} $*" >&2\nexit 97`)
  }

  return {
    root,
    home,
    bin,
    stub,
    calls,
    run,
    spawn,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}
