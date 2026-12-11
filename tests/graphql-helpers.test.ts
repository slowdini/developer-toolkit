import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { answerPaths, selectedPaths, sentQuery } from './helpers/graphql.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

describe('the GraphQL helpers', () => {
  describe('selectedPaths', () => {
    test('names a field by its alias, and adds the fields of an inline fragment at the same level', () => {
      const query = `query($n:Int!){
        repo: repository(owner:"a"){
          node{ __typename ... on Run{ name } ... on Status{ context } }
        }
      }`

      expect([...selectedPaths(query)].sort()).toEqual([
        'repo',
        'repo.node',
        'repo.node.__typename',
        'repo.node.context',
        'repo.node.name',
      ])
    })

    test('refuses a named fragment spread', () => {
      const query = 'query{ repository{ ...Parts } } fragment Parts on Repository{ name }'

      expect(() => selectedPaths(query)).toThrow('fragment spreads are not supported')
    })
  })

  describe('answerPaths', () => {
    test('walks each element of an array without a segment of its own, and stops at null', () => {
      const data = {
        repository: {
          nodes: [
            { name: 'a', author: { login: 'x' } },
            { name: 'b', author: null },
          ],
        },
        count: 2,
      }

      expect([...answerPaths(data)].sort()).toEqual([
        'count',
        'repository',
        'repository.nodes',
        'repository.nodes.author',
        'repository.nodes.author.login',
        'repository.nodes.name',
      ])
    })
  })

  describe('sentQuery', () => {
    let sandbox: Sandbox

    beforeEach(() => {
      sandbox = createSandbox()
    })

    afterEach(() => {
      sandbox.cleanup()
    })

    test('says so when the script sent no query', () => {
      expect(() => sentQuery(sandbox)).toThrow('no GraphQL request')
    })
  })
})
