// Reads the GraphQL query a script sent, and the answer a test gives it, as sets of the
// paths they name, so that a test can check that the query asks for what the answer holds.

import { Kind, parse, type SelectionSetNode } from 'graphql'
import { githubRequests } from './github.ts'
import type { Sandbox } from './sandbox.ts'

/**
 * The query text of the first `gh api graphql` request the script made. The stub writes each
 * -f and -F argument as a key=value line, and the script passes `query=` last, so the query
 * is everything after that key.
 */
export function sentQuery(sandbox: Sandbox): string {
  const request = githubRequests(sandbox).find(
    (one) => one.method === 'POST' && one.path === 'graphql',
  )
  if (request === undefined) throw new Error('the script sent no GraphQL request')
  const start = request.body.match(/^query=/m)
  if (start?.index === undefined) throw new Error('the GraphQL request has no query= line')
  return request.body.slice(start.index + 'query='.length).replace(/\n$/, '')
}

/**
 * Every field the query selects, as the key path it has in the answer, from the root of its
 * operation and with each prefix on its own: `repository`, `repository.pullRequest`. A field
 * goes by its alias when it has one. An inline fragment's fields sit at the level of the
 * fragment.
 */
export function selectedPaths(query: string): Set<string> {
  const paths = new Set<string>()

  function walk(selections: SelectionSetNode, prefix: string): void {
    for (const selection of selections.selections) {
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        throw new Error('fragment spreads are not supported')
      }
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        walk(selection.selectionSet, prefix)
        continue
      }
      const path = `${prefix}${(selection.alias ?? selection.name).value}`
      paths.add(path)
      if (selection.selectionSet !== undefined) walk(selection.selectionSet, `${path}.`)
    }
  }

  for (const definition of parse(query).definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) walk(definition.selectionSet, '')
  }
  return paths
}

/**
 * Every key in a test answer's `data`, as the path it has from the root, with each prefix on
 * its own. An array adds no segment: its elements' keys are the array's. `null` and the
 * other plain values end a path.
 */
export function answerPaths(data: unknown): Set<string> {
  const paths = new Set<string>()

  function walk(value: unknown, prefix: string): void {
    if (Array.isArray(value)) {
      for (const element of value) walk(element, prefix)
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        const path = `${prefix}${key}`
        paths.add(path)
        walk(inner, `${path}.`)
      }
    }
  }

  walk(data, '')
  return paths
}
