// The repository ships three plugins, for three harnesses, from one
// marketplace. Each plugin is installed from its own folder and gets nothing outside it.

import { describe, expect, test } from 'bun:test'
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { PLUGIN_NAMES, type PluginName, pluginDir, ROOT } from './helpers/plugins.ts'
import { createSandbox } from './helpers/sandbox.ts'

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
  displayName?: string
  name?: string
  version?: string
  dependencies?: string[]
}

function manifest(
  plugin: PluginName,
  harness: '.claude-plugin' | '.antigravity-plugin' | '.codex-plugin',
): Manifest {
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

  test('exposes the same skills and prerequisites in Codex', () => {
    const claude = manifest(plugin, '.claude-plugin')
    const codex = manifest(plugin, '.codex-plugin')
    expect(codex.name).toBe(plugin)
    for (const key of ['version', 'description', 'repository', 'homepage', 'license']) {
      expect(codex[key]).toBe(claude[key])
    }
    expect(codex.skills).toBe('./skills/')
    expect(codex.dependencies).toBeUndefined()
    const display = codex.interface as { displayName: string; longDescription: string }
    expect(manifest(plugin, '.antigravity-plugin').displayName).toBe(display.displayName)
    for (const dependency of claude.dependencies ?? [])
      expect(display.longDescription).toContain(dependency)
  })

  test('runs one session-start hook in each harness', () => {
    expect(manifest(plugin, '.codex-plugin').hooks).toBe('./hooks/codex.json')
    const codex = JSON.parse(readFileSync(join(dir, 'hooks', 'codex.json'), 'utf8'))
    expect(codex.hooks.SessionStart).toEqual([
      {
        matcher: 'startup|resume|clear|compact|fork',
        hooks: [
          {
            type: 'command',
            // biome-ignore lint/suspicious/noTemplateCurlyInString: Codex hook command
            command: '"${PLUGIN_ROOT}/hooks/session-start" --harness codex',
          },
        ],
      },
    ])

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

  test('resolves skill and companion paths in an isolated install from another cwd', async () => {
    const sandbox = createSandbox()
    try {
      const root = join(sandbox.root, 'installed plugins', plugin)
      cpSync(dir, root, { recursive: true })
      const scripts = new Set<string>()
      for (const name of skillsOf(plugin)) {
        const folder = join(root, 'skills', name)
        const skill = join(folder, 'SKILL.md')
        const body = readFileSync(skill, 'utf8')
        expect(body).toContain('two levels above')
        expect(body).toContain('<plugin>/scripts/')
        for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
          if (file.startsWith('evals/') || !file.endsWith('.md')) continue
          const page = join(folder, file)
          const text = readFileSync(page, 'utf8')
          expect(text).not.toContain('CLAUDE_PLUGIN_ROOT')
          for (const [, path] of text.matchAll(/<plugin>\/([\w./-]+)/g)) {
            const target = resolve(folder, '../..', path ?? '')
            expect(target.startsWith(`${root}/`)).toBe(true)
            expect(existsSync(target)).toBe(true)
            if (path?.match(/^scripts\/[\w-]+$/)) scripts.add(target)
          }
          for (const [, link] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
            if (!link || link.includes('://')) continue
            const target = resolve(dirname(page), link)
            expect(target.startsWith(`${root}/`)).toBe(true)
            expect(existsSync(target)).toBe(true)
          }
        }
      }
      expect(scripts.size).toBeGreaterThan(0)
      for (const script of scripts) {
        const result = await sandbox.run([script, '--help'])
        expect(result.code).toBe(0)
        expect(result.stderr).toBe('')
      }
    } finally {
      sandbox.cleanup()
    }
  })
})

describe('the plugins together', () => {
  test('carry one version in all nine manifests', () => {
    const versions = PLUGIN_NAMES.flatMap((plugin) => [
      manifest(plugin, '.claude-plugin').version,
      manifest(plugin, '.antigravity-plugin').version,
      manifest(plugin, '.codex-plugin').version,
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
        url: 'slowdini/developer-toolkit',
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
      expect(workflow).toContain(`plugins/${plugin}/.codex-plugin/plugin.json`)
      expect(workflow).toContain(`plugins/${plugin}/.antigravity-plugin/plugin.json`)
    }
  })
})
