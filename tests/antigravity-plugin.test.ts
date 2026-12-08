import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLUGIN } from './helpers/bot.ts'

const ROOT = join(PLUGIN, '..')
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

describe('Antigravity plugin layout', () => {
  test('ships .antigravity-plugin/plugin.json matching Claude Code manifest metadata', () => {
    const agyPath = join(PLUGIN, '.antigravity-plugin', 'plugin.json')
    const claudePath = join(PLUGIN, '.claude-plugin', 'plugin.json')
    expect(existsSync(agyPath)).toBe(true)

    const agy = JSON.parse(readFileSync(agyPath, 'utf8')) as Record<string, unknown>
    const claude = JSON.parse(readFileSync(claudePath, 'utf8')) as Record<string, unknown>

    expect(typeof agy).toBe('object')
    expect(agy).not.toBeNull()
    expect(Array.isArray(agy)).toBe(false)
    for (const key of Object.keys(agy)) {
      expect(ALLOWED_MANIFEST_FIELDS.has(key)).toBe(true)
    }
    expect(agy.name).toBe(claude.name)
    expect(agy.version).toBe(claude.version)
    expect(agy.description).toBe(claude.description)
    expect(agy.homepage).toBe(claude.homepage)
    expect(agy.repository).toBe(claude.repository)
  })

  test('ships root hooks.json with a flat SessionStart handler array and moves Claude hooks into plugin.json', () => {
    const hooksPath = join(PLUGIN, 'hooks.json')
    expect(existsSync(hooksPath)).toBe(true)
    expect(existsSync(join(PLUGIN, 'hooks', 'hooks.json'))).toBe(false)

    const hooks = JSON.parse(readFileSync(hooksPath, 'utf8')) as {
      'solo-developer-toolkit'?: {
        SessionStart?: Array<{ type?: string; command?: string }>
      }
    }
    expect(hooks['solo-developer-toolkit']?.SessionStart).toEqual([
      {
        type: 'command',
        command: './hooks/session-start --harness antigravity',
      },
    ])

    const claude = JSON.parse(
      readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'),
    ) as {
      hooks?: {
        SessionStart?: Array<{
          matcher?: string
          hooks?: Array<{ type?: string; command?: string }>
        }>
      }
    }
    expect(claude.hooks?.SessionStart).toEqual([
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
    ])
  })

  test('every skill has valid frontmatter under 1024 characters matching its directory name', () => {
    const skillsDir = join(PLUGIN, 'skills')
    const skills = readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
    expect(skills.length).toBeGreaterThan(0)

    for (const skill of skills) {
      expect(skill).toMatch(/^[a-z0-9-]+$/)
      const text = readFileSync(join(skillsDir, skill, 'SKILL.md'), 'utf8')
      const match = text.match(/^---\n([\s\S]*?)\n---\n/)
      const frontmatter = match?.[1] ?? ''
      expect(frontmatter.length).toBeGreaterThan(0)
      expect(frontmatter.length).toBeLessThan(1024)
      expect(frontmatter).toMatch(new RegExp(`^name:\\s*${skill}$`, 'm'))
      expect(frontmatter).toMatch(/^description:\s*\S/m)
    }
  })

  test('release-pr.yml bumps both Claude Code and Antigravity plugin manifests', () => {
    const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'release-pr.yml'), 'utf8')
    expect(workflow).toContain('plugin/.claude-plugin/plugin.json')
    expect(workflow).toContain('plugin/.antigravity-plugin/plugin.json')
  })
})
