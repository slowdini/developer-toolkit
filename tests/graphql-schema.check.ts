// Checks the GraphQL queries the scripts send against the schema GitHub publishes. It needs
// the network, so its name keeps it out of `bun test`. `bun run check:graphql` runs it.

import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import {
  buildSchema,
  type GraphQLSchema,
  NoDeprecatedCustomRule,
  parse,
  specifiedRules,
  validate,
} from 'graphql'
import { sentQuery } from './helpers/graphql.ts'
import { check, mergeCheckRoutes, mergeCheckSandbox } from './helpers/merge-check.ts'
import { watch, watchSandbox } from './helpers/pr-watch.ts'
import { pullRequest } from './helpers/pull-request.ts'
import type { Sandbox } from './helpers/sandbox.ts'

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
function problems(): string[] {
  const rules = [...specifiedRules, NoDeprecatedCustomRule]
  return validate(schema, parse(sentQuery(sandbox)), rules).map((error) => error.message)
}

describe("GitHub's GraphQL schema", () => {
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
