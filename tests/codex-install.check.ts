// Optional integration check with a local Git mirror and a throwaway Codex home.
// debug prompt-input renders skill discovery without starting a model run.
import { expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLUGIN_NAMES, pluginDir, ROOT } from './helpers/plugins.ts'
import { createSandbox } from './helpers/sandbox.ts'

test('Codex installs only the selected plugins from main and upgrades all installed versions', async () => {
  const codex = Bun.which('codex')
  if (!codex) throw new Error('This check requires the Codex CLI')
  const sandbox = createSandbox()
  try {
    const source = join(sandbox.root, 'source')
    const home = join(sandbox.home, '.codex')
    const cache = join(home, 'plugins', 'cache', 'developer-toolkit')
    mkdirSync(home)
    const env = {
      CODEX_HOME: home,
      SHELL: '/bin/bash',
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.file://${source}.insteadOf`,
      GIT_CONFIG_VALUE_0: 'https://github.com/slowdini/developer-toolkit.git',
    }
    async function run(...command: string[]) {
      const result = await sandbox.run(command, { env })
      if (result.code !== 0) throw new Error(`${command.join(' ')} failed: ${result.stderr}`)
      return result.stdout
    }
    const commit = async () => {
      await run('git', '-C', source, 'add', '.')
      await run(
        'git',
        '-C',
        source,
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '-qm',
        'feat: fixture',
      )
    }
    cpSync(join(ROOT, '.claude-plugin'), join(source, '.claude-plugin'), { recursive: true })
    for (const name of PLUGIN_NAMES)
      cpSync(pluginDir(name), join(source, 'plugins', name), { recursive: true })
    await run('git', 'init', '-b', 'main', source)
    await commit()
    await run(codex, 'plugin', 'marketplace', 'add', 'slowdini/developer-toolkit', '--ref', 'main')
    const expected: string[] = []
    for (const name of PLUGIN_NAMES) {
      const result = JSON.parse(
        await run(codex, 'plugin', 'add', `${name}@developer-toolkit`, '--json'),
      )
      const folder = join(cache, name, result.version)
      expect(result.installedPath).toBe(folder)
      expect(existsSync(join(folder, 'hooks', 'codex.json'))).toBe(true)
      expect(existsSync(join(folder, 'plugins'))).toBe(false)
      expect(readdirSync(cache).sort()).toEqual(
        [...PLUGIN_NAMES.slice(0, PLUGIN_NAMES.indexOf(name) + 1)].sort(),
      )
      for (const skill of readdirSync(join(folder, 'skills'))) expected.push(`${name}:${skill}`)
      const prompt = await run(codex, 'debug', 'prompt-input')
      for (const skill of expected) expect(prompt).toContain(skill)
    }
    expect(expected.length).toBe(9)
    const next = '99.0.0'
    for (const name of PLUGIN_NAMES) {
      for (const manifest of ['.claude-plugin', '.codex-plugin', '.antigravity-plugin']) {
        const file = join(source, 'plugins', name, manifest, 'plugin.json')
        const data = JSON.parse(readFileSync(file, 'utf8'))
        writeFileSync(file, JSON.stringify({ ...data, version: next }))
      }
    }
    await commit()
    await run(codex, 'plugin', 'marketplace', 'upgrade', 'developer-toolkit')
    const installed = JSON.parse(
      await run(codex, 'plugin', 'list', '--marketplace', 'developer-toolkit', '--json'),
    ).installed
    expect(installed).toHaveLength(3)
    for (const plugin of installed) expect(plugin.version).toBe(next)
  } finally {
    sandbox.cleanup()
  }
}, 30000)
