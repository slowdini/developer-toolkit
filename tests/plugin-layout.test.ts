// The repository ships three plugins, for Claude Code and for Antigravity, from one
// marketplace. Each plugin is installed from its own folder and gets nothing outside it.

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLUGIN_NAMES, type PluginName, pluginDir, ROOT } from './helpers/plugins.ts'

const ALLOWED_MANIFEST_FIELDS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
])

type Manifest = Record<string, unknown> & {
  name?: string
  version?: string
  dependencies?: string[]
}

function manifest(plugin: PluginName, harness: '.claude-plugin' | '.antigravity-plugin'): Manifest {
  return JSON.parse(readFileSync(join(pluginDir(plugin), harness, 'plugin.json'), 'utf8'))
}

function skillsOf(plugin: PluginName): string[] {
  return readdirSync(join(pluginDir(plugin), 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

describe.each(PLUGIN_NAMES)('%s', (plugin) => {
  const dir = pluginDir(plugin)

  test('ships an Antigravity manifest matching its Claude Code manifest', () => {
    const agy = manifest(plugin, '.antigravity-plugin')
    const claude = manifest(plugin, '.claude-plugin')

    for (const key of Object.keys(agy)) {
      expect(ALLOWED_MANIFEST_FIELDS.has(key)).toBe(true)
    }
    expect(claude.name).toBe(plugin)
    expect(agy.name).toBe(plugin)
    expect(agy.version).toBe(claude.version)
    expect(agy.description).toBe(claude.description)
    expect(agy.homepage).toBe(claude.homepage)
    expect(agy.repository).toBe(claude.repository)
  })

  test('runs the session-start hook in both harnesses', () => {
    expect(existsSync(join(dir, 'hooks', 'hooks.json'))).toBe(false)
    const hooks = JSON.parse(readFileSync(join(dir, 'hooks.json'), 'utf8'))
    expect(hooks[plugin]?.SessionStart).toEqual([
      { type: 'command', command: './hooks/session-start --harness antigravity' },
    ])

    expect(manifest(plugin, '.claude-plugin').hooks).toEqual({
      SessionStart: [
        {
          matcher: 'startup|resume|clear|compact|fork',
          hooks: [
            {
              type: 'command',
              // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude plugin manifest literal
              command: '"${CLAUDE_PLUGIN_ROOT}/hooks/session-start"',
            },
          ],
        },
      ],
    })
  })

  test('has skills with valid frontmatter under 1024 characters, named for their folders', () => {
    const skills = skillsOf(plugin)
    expect(skills.length).toBeGreaterThan(0)

    for (const skill of skills) {
      expect(skill).toMatch(/^[a-z0-9-]+$/)
      const text = readFileSync(join(dir, 'skills', skill, 'SKILL.md'), 'utf8')
      const frontmatter = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
      expect(frontmatter.length).toBeGreaterThan(0)
      expect(frontmatter.length).toBeLessThan(1024)
      expect(frontmatter).toMatch(new RegExp(`^name:\\s*${skill}$`, 'm'))
      expect(frontmatter).toMatch(/^description:\s*\S/m)
    }
  })

  test('holds every file its scripts read', () => {
    const scripts = join(dir, 'scripts')
    const missing: string[] = []
    for (const name of readdirSync(scripts)) {
      const path = join(scripts, name)
      if (name === 'lib' || name === 'shims') continue
      const text = readFileSync(path, 'utf8')
      for (const [, file] of text.matchAll(/\$HERE\/lib\/([A-Za-z0-9._-]+)/g)) {
        if (!existsSync(join(scripts, 'lib', file ?? ''))) missing.push(`${name}: lib/${file}`)
      }
      for (const [, module] of text.matchAll(/include "([a-z-]+)"/g)) {
        if (!existsSync(join(scripts, 'lib', `${module}.jq`))) missing.push(`${name}: ${module}.jq`)
      }
    }
    expect(missing).toEqual([])
  })

  test('has every script its skills name', () => {
    const missing: string[] = []
    for (const skill of skillsOf(plugin)) {
      const text = readFileSync(join(dir, 'skills', skill, 'SKILL.md'), 'utf8')
      for (const [, script] of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/([a-z-]+)/g)) {
        if (!existsSync(join(dir, 'scripts', script ?? ''))) missing.push(`${skill}: ${script}`)
      }
    }
    expect(missing).toEqual([])
  })
})

describe('the plugins together', () => {
  test('carry one version in all six manifests', () => {
    const versions = PLUGIN_NAMES.flatMap((plugin) => [
      manifest(plugin, '.claude-plugin').version,
      manifest(plugin, '.antigravity-plugin').version,
    ])
    expect(new Set(versions).size).toBe(1)
  })

  test('name each skill once, because Antigravity gives skills no namespace', () => {
    const skills = PLUGIN_NAMES.flatMap(skillsOf)
    expect(skills.length).toBe(new Set(skills).size)
  })

  test('depend on each other from the bot down to the dev tools', () => {
    expect(manifest('dtk-dev-tools', '.claude-plugin').dependencies).toBeUndefined()
    expect(manifest('dtk-maintainer-tools', '.claude-plugin').dependencies).toEqual([
      'dtk-dev-tools',
    ])
    expect(manifest('dtk-bot', '.claude-plugin').dependencies).toEqual([
      'dtk-maintainer-tools',
      'dtk-dev-tools',
    ])
  })

  test('are listed in the marketplace, each installed from its folder on main', () => {
    const marketplace = JSON.parse(
      readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'),
    ) as { name: string; plugins: Array<{ name: string; source: Record<string, string> }> }

    expect(marketplace.name).toBe('developer-toolkit')
    expect(marketplace.plugins.map((entry) => entry.name)).toEqual([...PLUGIN_NAMES])
    for (const entry of marketplace.plugins) {
      expect(entry.source).toEqual({
        source: 'git-subdir',
        url: 'slowdini/solo-developer-toolkit',
        path: `plugins/${entry.name}`,
        ref: 'main',
      })
    }
  })

  test('carry copies of the files in shared/ that match them', () => {
    const result = Bun.spawnSync(['bash', join(ROOT, 'scripts', 'sync-shared.sh'), '--check'])
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
  })

  test('are all bumped by release-pr.yml', () => {
    const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'release-pr.yml'), 'utf8')
    for (const plugin of PLUGIN_NAMES) {
      expect(workflow).toContain(`plugins/${plugin}/.claude-plugin/plugin.json`)
      expect(workflow).toContain(`plugins/${plugin}/.antigravity-plugin/plugin.json`)
    }
  })
})
