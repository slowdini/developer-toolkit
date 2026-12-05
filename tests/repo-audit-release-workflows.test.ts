// repo-audit and the release workflows: which file it takes for the one that publishes
// a release, and which it holds to the toolkit's shared actions.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { at, baselineRepo, type Routes } from './helpers/github.ts'
import { finding, notOk, runAudit } from './helpers/repo-audit.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const LISTING = at('contents/.github/workflows?ref=dev')
const file = (name: string) => at(`contents/.github/workflows/${name}?ref=dev`)

/** The publishing workflow as the toolkit installs it. */
const PUBLISHING = baselineRepo()[file('release.yml')]?.text ?? ''
/** A `release.yml` that belongs to another tool: it builds when a tag is pushed. */
const ANOTHER_TOOLS =
  'name: Release\non:\n  push:\n    tags: ["v*"]\njobs:\n  build:\n    steps:\n      - run: dist build\n'
/** A `release-pr.yml` that opens the release pull request with steps of its own. */
const OWN_RELEASE_PR =
  'name: Release PR\njobs:\n  open:\n    steps:\n      - run: gh pr create --base main\n        env:\n          GH_TOKEN: $' +
  '{{ secrets.RELEASE_PR_TOKEN }}\n'

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

/** The baseline repository with workflow files added, replaced or, with null, removed. */
function withWorkflows(changes: Record<string, string | null>): Routes {
  const routes = baselineRepo()
  const names = new Set(['ci.yml', 'release-pr.yml', 'release.yml'])
  for (const [name, text] of Object.entries(changes)) {
    if (text === null) {
      names.delete(name)
      delete routes[file(name)]
    } else {
      names.add(name)
      routes[file(name)] = { text }
    }
  }
  routes[LISTING] = { body: [...names].map((name) => ({ name, type: 'file' })) }
  return routes
}

const audit = async (changes: Record<string, string | null>) =>
  (await runAudit(sandbox, withWorkflows(changes))).report

describe('the workflow that publishes a release', () => {
  test('is the one that calls the shared action, where another tool owns release.yml', async () => {
    const report = await audit({ 'release.yml': ANOTHER_TOOLS, 'tag-release.yml': PUBLISHING })

    expect(notOk(report)).toEqual([])
    expect(finding(report, 'shared-actions').ok).toBe(true)
    expect(finding(report, 'release-workflows').summary).toContain('`tag-release.yml`')
    expect(finding(report, 'release-workflows').summary).not.toContain('`release.yml`')
  })

  test('needs no release.yml', async () => {
    const report = await audit({ 'release.yml': null, 'publish.yml': PUBLISHING })

    expect(notOk(report)).toEqual([])
    expect(finding(report, 'release-workflows').summary).toContain('`publish.yml`')
  })

  test('is release.yml where no workflow calls the shared action', async () => {
    const report = await audit({ 'release.yml': ANOTHER_TOOLS })

    expect(notOk(report)).toEqual(['shared-actions'])
    expect(finding(report, 'release-workflows').summary).toContain('`release.yml`')
  })

  test('is missing as release.yml where there is neither', async () => {
    const report = await audit({ 'release.yml': null })

    expect(notOk(report)).toEqual(['release-workflows', 'shared-actions'])
    expect(finding(report, 'release-workflows').summary).toContain('`release.yml`')
    expect(finding(report, 'release-workflows').summary).not.toContain('`release-pr.yml`')
  })
})

describe('the shared actions', () => {
  test("aren't asked of a release.yml by its name", async () => {
    const report = await audit({ 'release.yml': ANOTHER_TOOLS })

    const { summary } = finding(report, 'shared-actions')
    expect(summary).toContain('no workflow uses the shared `publish-release` action')
    expect(summary).not.toContain('`release.yml`')
  })

  test('are asked of release-pr.yml by its name', async () => {
    const report = await audit({ 'release-pr.yml': OWN_RELEASE_PR })

    expect(notOk(report)).toEqual(['shared-actions'])
    expect(finding(report, 'shared-actions').summary).toContain(
      "`release-pr.yml` doesn't use the shared `open-release-pr` action",
    )
  })

  test("aren't met by an open-release-pr call in another file", async () => {
    const opening = baselineRepo()[file('release-pr.yml')]?.text ?? ''
    const report = await audit({ 'release-pr.yml': OWN_RELEASE_PR, 'cut-release.yml': opening })

    expect(notOk(report)).toEqual(['shared-actions'])
    expect(finding(report, 'shared-actions').summary).toContain('`release-pr.yml`')
  })
})
