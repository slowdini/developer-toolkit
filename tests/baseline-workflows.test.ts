import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLUGIN, SCRIPTS } from './helpers/bot.ts'

const BASELINE = join(PLUGIN, 'baseline')
const WORKFLOWS = join(BASELINE, 'workflows')
const ACTIONS = join(PLUGIN, '..', 'actions')
const RELEASE_FLOW = join(PLUGIN, 'skills', 'set-up-repo', 'references', 'release-flow.md')

function workflow(name: string): string {
  return readFileSync(join(WORKFLOWS, name), 'utf8')
}

/** The check names the baseline ruleset in `file` requires. */
function requiredChecks(file: string): string[] {
  const ruleset = JSON.parse(readFileSync(join(BASELINE, 'rulesets', file), 'utf8'))
  const rule = ruleset.rules.find(
    (entry: { type: string }) => entry.type === 'required_status_checks',
  )
  return rule.parameters.required_status_checks.map((check: { context: string }) => check.context)
}

/** Those of `contexts` that no job of the workflows reports, as repo-apply's guard works it out. */
function unreported(workflows: Record<string, string>, contexts: string[]): string[] {
  const result = Bun.spawnSync(
    [
      'jq',
      '-c',
      '-L',
      join(SCRIPTS, 'lib'),
      '--argjson',
      'contexts',
      JSON.stringify(contexts),
      'include "workflows"; unreported($contexts)',
    ],
    { stdin: Buffer.from(JSON.stringify(workflows)) },
  )
  expect(result.exitCode).toBe(0)
  return JSON.parse(result.stdout.toString())
}

/** The words in `text` that stand for something a repository fills in. */
function placeholders(text: string): string[] {
  return [...new Set(text.match(/\b[A-Z]+_(COMMAND|FILE)\b/g) ?? [])].sort()
}

describe('the caller workflows a repository is set up from', () => {
  test('report every check the ruleset for main requires', () => {
    const required = requiredChecks('main.json')

    expect(required.length).toBeGreaterThan(0)
    expect(unreported({ 'ci.yml': workflow('ci.yml') }, required)).toEqual([])
  })

  test('call actions that this repository has, at the v0 tag', () => {
    const calls = readdirSync(WORKFLOWS).flatMap((name) =>
      [...workflow(name).matchAll(/uses: slowdini\/solo-developer-toolkit\/actions\/(\S+)/g)].map(
        (match) => match[1] ?? '',
      ),
    )

    expect(calls.sort()).toEqual(['open-release-pr@v0', 'publish-release@v0', 'release-guard@v0'])
    for (const call of calls) {
      expect(existsSync(join(ACTIONS, call.replace('@v0', ''), 'action.yml'))).toBe(true)
    }
  })

  test('read the version with the same placeholder everywhere', () => {
    for (const name of ['ci.yml', 'release-pr.yml', 'release.yml']) {
      expect(workflow(name)).toContain('version-command: VERSION_COMMAND')
    }
  })
})

describe('what set-up-repo says to fill in', () => {
  test('names every placeholder the templates contain', () => {
    const templates = [
      ...readdirSync(WORKFLOWS).map((name) => workflow(name)),
      readFileSync(join(BASELINE, 'RELEASE.md'), 'utf8'),
    ]
    const used = placeholders(templates.join('\n'))
    const reference = readFileSync(RELEASE_FLOW, 'utf8')

    expect(used).toEqual(['BUMP_COMMAND', 'CHECK_COMMAND', 'VERSION_COMMAND', 'VERSION_FILE'])
    for (const placeholder of used) {
      expect(reference).toContain(`\`${placeholder}\``)
    }
  })
})
