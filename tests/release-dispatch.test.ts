import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { githubRequests, REPO, type Routes, stubGitHub } from './helpers/github.ts'
import { MAINTAINER_SCRIPTS } from './helpers/plugins.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const RELEASE_DISPATCH = join(MAINTAINER_SCRIPTS, 'release-dispatch')
const WORKFLOW = `repos/${REPO}/actions/workflows/release-pr.yml`
const RUNS = `GET ${WORKFLOW}/runs?event=workflow_dispatch&per_page=10`
const DISPATCH = `POST ${WORKFLOW}/dispatches`

let sandbox: Sandbox

beforeEach(() => {
  sandbox = createSandbox()
  // The script waits between looks at the run list. No test needs the wait.
  sandbox.stub('sleep', '')
})

afterEach(() => {
  sandbox.cleanup()
})

function url(id: number): string {
  return `https://github.com/${REPO}/actions/runs/${id}`
}

function runs(...ids: number[]) {
  return { body: { workflow_runs: ids.map((id) => ({ id, html_url: url(id) })) } }
}

/**
 * A repository with the release workflow and two earlier runs of it. Run 13 is in the
 * list from the script's `look`th look on, where the first look is the one it takes
 * before it starts the workflow.
 */
function repository(look = 2): Routes {
  return {
    [`GET repos/${REPO}`]: { body: { full_name: REPO, default_branch: 'dev' } },
    [`GET ${WORKFLOW}`]: { body: { state: 'active' } },
    [RUNS]: { ...runs(12, 11), times: look - 1, later: runs(13, 12, 11) },
    [DISPATCH]: { status: 204 },
  }
}

async function dispatch(routes: Routes, version = '1.3.0') {
  stubGitHub(sandbox, routes)
  return sandbox.run([RELEASE_DISPATCH, '--repo', REPO, version])
}

function writes() {
  return githubRequests(sandbox).filter((request) => request.method !== 'GET')
}

describe('release-dispatch', () => {
  test('starts the release workflow with the version and prints the run it started', async () => {
    const result = await dispatch(repository())

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ run_id: 13, url: url(13) })
    expect(writes().map((request) => `${request.method} ${request.path}`)).toEqual([DISPATCH])
    expect(JSON.parse(writes()[0]?.body ?? '')).toEqual({
      ref: 'dev',
      inputs: { version: '1.3.0' },
    })
  })

  test('acts as the user, whose release this is', async () => {
    await dispatch(repository())

    const requests = githubRequests(sandbox)
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every((request) => request.asUser && !request.hadToken)).toBe(true)
  })

  test('waits for the run to show up', async () => {
    const result = await dispatch(repository(5))

    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout).run_id).toBe(13)
  })

  test('takes the run from the answer when GitHub names it there', async () => {
    const routes = repository()
    routes[DISPATCH] = { body: { workflow_run_id: 14, run_url: 'unused', html_url: url(14) } }

    const result = await dispatch(routes)

    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ run_id: 14, url: url(14) })
  })

  test('says that the workflow was started when its run never shows up', async () => {
    const routes = repository()
    routes[RUNS] = runs(12, 11)

    const result = await dispatch(routes)

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('was started')
    expect(result.stderr).toContain(`https://github.com/${REPO}/actions/workflows/release-pr.yml`)
    expect(writes().length).toBe(1)
  })

  test('refuses a version that is not X.Y.Z before it asks GitHub anything', async () => {
    for (const version of ['v1.3.0', '1.3', 'next', '1.3.0-rc.1']) {
      const result = await dispatch(repository(), version)

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('X.Y.Z')
    }
    expect(githubRequests(sandbox)).toEqual([])
  })

  test('refuses when the repository has no release workflow', async () => {
    const routes = repository()
    delete routes[`GET ${WORKFLOW}`]

    const result = await dispatch(routes)

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('release-pr.yml')
    expect(writes()).toEqual([])
  })

  test('refuses when the release workflow is switched off', async () => {
    const routes = repository()
    routes[`GET ${WORKFLOW}`] = { body: { state: 'disabled_manually' } }

    const result = await dispatch(routes)

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('gh workflow enable release-pr.yml')
    expect(writes()).toEqual([])
  })

  test("reports GitHub's refusal to start it", async () => {
    const routes = repository()
    routes[DISPATCH] = {
      status: 422,
      body: { message: 'Unexpected inputs provided: ["version"]', status: '422' },
    }

    const result = await dispatch(routes)

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Unexpected inputs provided')
    expect(result.stdout).toBe('')
  })
})
