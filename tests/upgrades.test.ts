// What a change owes the people who already use the toolkit (AGENTS.md, "Releases").
// Two things are checked here: that each upgrade step has the form AGENTS.md gives it,
// and that nobody changes a file repositories were set up from, or an action's
// interface, without recording what that asks of them.

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MAINTAINER_SCRIPTS, MAINTAINER_TOOLS, ROOT } from './helpers/plugins.ts'

const UPGRADES = join(MAINTAINER_TOOLS, 'upgrades')
const LOCK = join(import.meta.dir, 'baseline.lock.json')
const AUDIT_RULES = join(MAINTAINER_SCRIPTS, 'lib', 'repo-audit.jq')
const SECTIONS = ['## Applies to', '## Check', '## Do']
// The steps a release shipped and a later one replaced. Repositories have recorded
// these ids as reviewed, so a new step never takes one of them.
const REPLACED = ['0001-release-commit-message']

type Entry = { sha256: string; covered_by: string }

/** The step ids: the names of the files in the upgrades folder, without `.md`. */
function stepIds(): string[] {
  return readdirSync(UPGRADES)
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.slice(0, -'.md'.length))
    .sort()
}

function step(id: string): string {
  return readFileSync(join(UPGRADES, `${id}.md`), 'utf8')
}

/** The lines between the two `---` lines a step starts with. */
function frontmatter(text: string): string[] {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/)
  return match?.[1]?.split('\n') ?? []
}

/** The text under `heading`, up to the next heading of the same level. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`)
  if (start === -1) return ''
  const body = text.slice(start + heading.length + 2)
  const end = body.indexOf('\n## ')
  return (end === -1 ? body : body.slice(0, end)).trim()
}

/** Every file under `dir`, as a path from the repository's root. */
function filesUnder(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = `${dir}/${name}`
    return statSync(join(ROOT, path)).isDirectory() ? filesUnder(path) : [path]
  })
}

/** What a repository copies or calls: the baseline's files and each action's interface. */
function lockedFiles(): string[] {
  const interfaces = readdirSync(join(ROOT, 'actions'))
    .map((name) => `actions/${name}/action.yml`)
    .filter((path) => existsSync(join(ROOT, path)))
  return [...filesUnder('plugins/dtk-maintainer-tools/baseline'), ...interfaces].sort()
}

function sha256(path: string): string {
  return new Bun.CryptoHasher('sha256').update(readFileSync(join(ROOT, path))).digest('hex')
}

function lock(): Record<string, Entry> {
  return JSON.parse(readFileSync(LOCK, 'utf8'))
}

describe('the upgrade steps', () => {
  test('are the only files in the upgrades folder, each named NNNN-short-name.md', () => {
    const names = readdirSync(UPGRADES)

    expect(names.length).toBeGreaterThan(0)
    expect(names.filter((name) => !/^\d{4}-[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(name))).toEqual([])
  })

  test('each start with a title and whether the step is optional, and nothing else', () => {
    for (const id of stepIds()) {
      const lines = frontmatter(step(id))

      expect(lines.map((line) => line.replace(/:.*/, ''))).toEqual(['title', 'optional'])
      expect(lines[0]).toMatch(/^title: \S/)
      expect(lines[1]).toMatch(/^optional: (true|false)$/)
    }
  })

  test('each say where they apply, how to check for them and what to do, in that order', () => {
    for (const id of stepIds()) {
      const text = step(id)
      const headings = text.split('\n').filter((line) => line.startsWith('## '))

      expect(headings).toEqual(SECTIONS)
      for (const heading of SECTIONS) {
        expect(section(text, heading)).not.toBe('')
      }
    }
  })

  // A step that doesn't apply is recorded as reviewed and never sorted again. So where
  // it applies has to be told from the files a repository was set up with, which last,
  // and not from something a command works out today, such as how the recent commits
  // are written. This catches the command, which is the form such a condition takes.
  test('each say where they apply by the files a repository has, with no command to run', () => {
    const withCommand = stepIds().filter((id) => {
      const applies = section(step(id), '## Applies to')
      return /^\s*```/m.test(applies) || /`(git|gh) [^`]*`/.test(applies)
    })

    expect(withCommand).toEqual([])
  })

  test('leave the id of a replaced step unused', () => {
    expect(stepIds().filter((id) => REPLACED.includes(id))).toEqual([])
  })
})

describe('the lock on what repositories copy and call', () => {
  test('lists every baseline file and every action interface, and nothing else', () => {
    expect(Object.keys(lock()).sort()).toEqual(lockedFiles())
  })

  test('holds each file as it is now', () => {
    const entries = lock()
    const changed = lockedFiles()
      .filter((path) => entries[path] !== undefined && entries[path].sha256 !== sha256(path))
      .map(
        (path) =>
          `${path} changed: its sha256 is now ${sha256(path)}. Put that in tests/baseline.lock.json with what covers the change for existing users (AGENTS.md, "Releases").`,
      )

    expect(changed).toEqual([])
  })

  test('says for each file what covers it for existing users', () => {
    const steps = stepIds()
    const auditRules = readFileSync(AUDIT_RULES, 'utf8')
    const unresolved = Object.entries(lock())
      .filter(([, entry]) => {
        const [kind, rest = ''] = entry.covered_by.split(/:(.*)/s)
        if (kind === 'upgrade') return !steps.includes(rest)
        if (kind === 'finding') return !auditRules.includes(`"${rest}"`)
        return kind !== 'none' || rest.trim() === ''
      })
      .map(([path, entry]) => `${path}: ${entry.covered_by}`)

    expect(unresolved).toEqual([])
  })
})
