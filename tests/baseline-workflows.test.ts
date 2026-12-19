import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAINTAINER_SCRIPTS, MAINTAINER_TOOLS, ROOT } from './helpers/plugins.ts'

const BASELINE = join(MAINTAINER_TOOLS, 'baseline')
const WORKFLOWS = join(BASELINE, 'workflows')
const ACTIONS = join(ROOT, 'actions')
const RELEASE_FLOW = join(
  MAINTAINER_TOOLS,
  'skills',
  'set-up-repo',
  'references',
  'release-flow.md',
)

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
      join(MAINTAINER_SCRIPTS, 'lib'),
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

/** The lines of the job `id` in a workflow, up to the next job. */
function job(text: string, id: string): string {
  const lines = text.split('\n')
  const start = lines.indexOf(`  ${id}:`)
  expect(start).not.toBe(-1)
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line))
  return lines.slice(start, end === -1 ? undefined : end).join('\n')
}

/** What the steps in `text` use, in order. */
function stepUses(text: string): string[] {
  return [...text.matchAll(/^ *- uses: (\S+)$/gm)].map((match) => match[1] ?? '')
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
      [...workflow(name).matchAll(/uses: slowdini\/developer-toolkit\/actions\/(\S+)/g)].map(
        (match) => match[1] ?? '',
      ),
    )

    expect(calls.sort()).toEqual([
      'merge-base-in@v0',
      'open-release-pr@v0',
      'publish-release@v0',
      'recheck-pull-requests@v0',
      'release-guard@v0',
    ])
    for (const call of calls) {
      expect(existsSync(join(ACTIONS, call.replace('@v0', ''), 'action.yml'))).toBe(true)
    }
  })

  test('read the version with the same placeholder everywhere', () => {
    for (const name of ['ci.yml', 'release-pr.yml', 'release.yml']) {
      expect(workflow(name)).toContain('version-command: VERSION_COMMAND')
    }
  })

  test('read the release token only in the release-pr environment', () => {
    const own = readFileSync(join(ROOT, '.github', 'workflows', 'release-pr.yml'), 'utf8')

    expect(workflow('release-pr.yml')).toMatch(/^ {4}environment: release-pr$/m)
    expect(own).toMatch(/^ {4}environment: release-pr$/m)
    expect(readdirSync(WORKFLOWS).filter((name) => workflow(name).includes('secrets.'))).toEqual([
      'release-pr.yml',
    ])
  })

  // A ruleset keeps everyone but admins from making or moving this repository's v* tags,
  // and v0 is what other repositories run. Only the release job holds a token that may.
  test("tag this repository's releases with a token kept in the release environment", () => {
    const own = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8')

    expect(own).toMatch(/^ {4}environment: release$/m)
    expect(own.match(/token: \$\{\{ secrets\.RELEASE_TOKEN \}\}/g)).toHaveLength(2)
    expect(own).not.toContain('contents: write')
  })
})

describe('the checks after a merge into dev', () => {
  const ownWorkflows = join(ROOT, '.github', 'workflows')
  const own = (name: string) => readFileSync(join(ownWorkflows, name), 'utf8')
  const required = [
    ...new Set([...requiredChecks('default-branch.json'), ...requiredChecks('main.json')]),
  ]

  test('build dev with ci.yml after each merge, under a name no ruleset requires', () => {
    for (const afterMerge of [workflow('after-merge.yml'), own('after-merge.yml')]) {
      expect(afterMerge).toMatch(/^on:\n {2}push:\n {4}branches: \[dev\]$/m)
      expect(job(afterMerge, 'checks')).toMatch(/^ {4}uses: \.\/\.github\/workflows\/ci\.yml$/m)
      expect(unreported({ 'after-merge.yml': afterMerge }, required)).toEqual(required)
      // A caller that shares a concurrency group with the workflow it calls waits for itself.
      expect(afterMerge).not.toContain('concurrency:')
    }
  })

  test('re-run the open pull requests with a token that may', () => {
    // This repository calls its own copy, which it has to check out first.
    for (const [afterMerge, steps] of [
      [
        workflow('after-merge.yml'),
        ['slowdini/developer-toolkit/actions/recheck-pull-requests@v0'],
      ],
      [own('after-merge.yml'), ['actions/checkout@v7', './actions/recheck-pull-requests']],
    ] as const) {
      const recheck = job(afterMerge, 'recheck')
      expect(stepUses(recheck)).toEqual([...steps])
      expect(recheck).toMatch(/^ {6}actions: write$/m)
      expect(recheck).toMatch(/^ {6}pull-requests: read$/m)
    }
  })

  test('let ci.yml be called, and give each merge its own run', () => {
    for (const ci of [workflow('ci.yml'), own('ci.yml')]) {
      expect(ci).toMatch(/^ {2}workflow_call:$/m)
      expect(ci).toContain(
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression, not a template
        "group: ci-${{ github.event_name == 'push' && github.sha || github.ref }}",
      )
    }
  })

  test('merge the base in right after the checks job checks out', () => {
    expect(stepUses(job(workflow('ci.yml'), 'checks')).slice(0, 2)).toEqual([
      'actions/checkout@v7',
      'slowdini/developer-toolkit/actions/merge-base-in@v0',
    ])
    expect(stepUses(job(own('ci.yml'), 'checks')).slice(0, 2)).toEqual([
      'actions/checkout@v7',
      './actions/merge-base-in',
    ])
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
