// Checks the GraphQL queries the scripts send against the schema GitHub publishes. It needs
// the network, so its name keeps it out of `bun test`. `bun run check:graphql` runs it.

import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import {
  buildSchema,
  type GraphQLSchema,
  NoDeprecatedCustomRule,
  parse,
  specifiedRules,
  validate,
} from 'graphql'
import { githubRequests, stubGitHub } from './helpers/github.ts'
import { sentQuery } from './helpers/graphql.ts'
import { check, mergeCheckRoutes, mergeCheckSandbox } from './helpers/merge-check.ts'
import { DEV_SCRIPTS } from './helpers/plugins.ts'
import { autoMergeRepo, autoMergeView, enabled, requested } from './helpers/pr-auto-merge.ts'
import { watch, watchSandbox } from './helpers/pr-watch.ts'
import { HEAD, looks, pullRequest } from './helpers/pull-request.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

const SCHEMA_URL = 'https://docs.github.com/public/fpt/schema.docs.graphql'

let schema: GraphQLSchema
let sandbox: Sandbox

beforeAll(async () => {
  const response = await fetch(SCHEMA_URL)
  if (!response.ok) throw new Error(`${SCHEMA_URL} answered ${response.status}`)
  // GitHub's schema deprecates fields of an object that the object's interface doesn't, which
  // the GraphQL specification forbids. graphql refuses such a schema unless told it is valid.
  schema = buildSchema(await response.text(), { assumeValid: true })
})

afterEach(() => {
  sandbox.cleanup()
})

/**
 * What GitHub's schema has against the query the script sent. A deprecated field counts:
 * GitHub marks a field months before it removes it.
 */
function problems(query = sentQuery(sandbox)): string[] {
  const rules = [...specifiedRules, NoDeprecatedCustomRule]
  return validate(schema, parse(query), rules).map((error) => error.message)
}

describe("GitHub's GraphQL schema", () => {
  test('accepts the bot auto-merge read and the pinned request', async () => {
    sandbox = createSandbox()
    const cwd = await autoMergeRepo(sandbox)
    stubGitHub(sandbox, { 'POST graphql': looks(autoMergeView(), requested, enabled) })
    const result = await sandbox.run([join(DEV_SCRIPTS, 'pr-open'), 'existing', '41', HEAD], {
      cwd,
    })
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout).status).toBe('on')
    const operations = new Set(
      githubRequests(sandbox).map((r) => r.body.split('query=')[1]?.trim()),
    )
    expect(operations.size).toBe(2)
    for (const operation of operations) {
      if (!operation) throw new Error('missing GraphQL operation')
      expect(problems(operation)).toEqual([])
    }
  })

  test('has everything pr-watch asks for', async () => {
    sandbox = watchSandbox()
    await watch(sandbox, pullRequest({ state: 'MERGED' }))

    expect(problems()).toEqual([])
  })

  test('has everything merge-check asks for', async () => {
    sandbox = mergeCheckSandbox()
    await check(sandbox, mergeCheckRoutes())

    expect(problems()).toEqual([])
  })
})
