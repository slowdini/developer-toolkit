// A stubbed `gh api` that answers from a table of routes, and a repository that matches
// the toolkit's baseline to start each test from.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLUGIN } from './bot.ts'
import type { Sandbox } from './sandbox.ts'

/** What one route answers. A status of 400 or more makes gh fail, as it does for an HTTP error. */
export interface Answer {
  status?: number
  body?: unknown
  /** A raw body, for file contents fetched with the raw media type. */
  text?: string
}

/** Keyed by "METHOD path", with the path exactly as the script passes it to `gh api`. */
export type Routes = Record<string, Answer>

export interface GitHubRequest {
  method: string
  path: string
  /** The JSON given with --input, or the -f/-F fields as key=value lines. */
  body: string
  asUser: boolean
  hadToken: boolean
}

function stateDir(sandbox: Sandbox): string {
  return join(sandbox.root, 'github')
}

/**
 * Replaces gh with a stub that serves `routes`. Anything else gets a 404, which is also
 * what GitHub answers for a setting that isn't there.
 */
export function stubGitHub(sandbox: Sandbox, routes: Routes): void {
  const dir = stateDir(sandbox)
  mkdirSync(join(dir, 'bodies'), { recursive: true })
  mkdirSync(join(dir, 'answers'), { recursive: true })

  const cases = Object.entries(routes).map(([key, answer], index) => {
    const status = answer.status ?? 200
    const file = join(dir, 'answers', String(index))
    const failed = status >= 400
    const content =
      answer.text ??
      (answer.body !== undefined
        ? JSON.stringify(answer.body)
        : failed
          ? JSON.stringify({ message: `HTTP ${status}`, status: String(status) })
          : '')
    writeFileSync(file, content)
    return `  '${key}') cat '${file}'; exit ${failed ? 1 : 0} ;;`
  })

  sandbox.stub(
    'gh',
    `if [ "$1" != api ]; then echo "gh stub: only gh api is stubbed, got: $*" >&2; exit 97; fi
shift
method=GET; path=""; body=""
while [ $# -gt 0 ]; do
  case "$1" in
    -X|--method) method=$2; shift 2 ;;
    --input) body=$(cat); [ "$method" = GET ] && method=POST; shift 2 ;;
    -f|-F) body="$body$2"$'\\n'; [ "$method" = GET ] && method=POST; shift 2 ;;
    -H) shift 2 ;;
    -*) shift ;;
    *) [ -z "$path" ] && path=$1; shift ;;
  esac
done
count=$(($(cat '${dir}/count' 2>/dev/null || echo 0) + 1))
echo "$count" > '${dir}/count'
printf '%s' "$body" > '${dir}/bodies/'"$count"
printf '%s\\t%s\\t%s\\t%s\\n' "$method" "$path" "\${SDT_GH_AS_USER:-}" "\${GH_TOKEN:+set}" >> '${dir}/requests'
case "$method $path" in
${cases.join('\n')}
  *) echo '{"message":"Not Found","status":"404"}'; exit 1 ;;
esac`,
  )
}

/** Every request the stub received, oldest first. */
export function githubRequests(sandbox: Sandbox): GitHubRequest[] {
  const dir = stateDir(sandbox)
  const log = join(dir, 'requests')
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line, index) => {
      const [method = '', path = '', asUser = '', token = ''] = line.split('\t')
      return {
        method,
        path,
        body: readFileSync(join(dir, 'bodies', String(index + 1)), 'utf8'),
        asUser: asUser === '1',
        hadToken: token === 'set',
      }
    })
}

export const REPO = 'acme/widgets'

interface Ruleset {
  id: number
  name: string
  rules: Array<{ type: string; parameters?: Record<string, unknown> }>
  [key: string]: unknown
}

export function baselineRuleset(file: string, id: number): Ruleset {
  const ruleset = JSON.parse(readFileSync(join(PLUGIN, 'baseline', 'rulesets', file), 'utf8'))
  return { ...ruleset, id }
}

/** The rules of a ruleset in the form GitHub lists them for a branch they apply to. */
export function rulesFor(ruleset: Ruleset): unknown[] {
  return ruleset.rules.map((rule) => ({
    ...rule,
    ruleset_id: ruleset.id,
    ruleset_source_type: 'Repository',
  }))
}

const CI_YML = `name: CI
on:
  pull_request:
    branches: [dev, main]
jobs:
  checks:
    name: Checks
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
  release-guard:
    name: Release guard
    if: github.base_ref == 'main'
    runs-on: ubuntu-latest
    steps:
      - uses: slowdini/solo-developer-toolkit/actions/release-guard@v0
`

const RELEASE_PR_YML = `name: Release PR
on:
  workflow_dispatch:
jobs:
  open:
    runs-on: ubuntu-latest
    steps:
      - uses: slowdini/solo-developer-toolkit/actions/open-release-pr@v0
        with:
          token: \${{ secrets.RELEASE_PR_TOKEN }}
`

const RELEASE_YML = `name: Release
on:
  push:
    branches: [main]
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: slowdini/solo-developer-toolkit/actions/publish-release@v0
`

/**
 * The routes of a public repository that matches all three layers of the baseline:
 * `dev` as the default branch, both rulesets, the release workflows and the security
 * settings. A test changes or deletes entries to describe drift.
 */
export function baselineRepo(): Routes {
  const defaultRuleset = baselineRuleset('default-branch.json', 1)
  const mainRuleset = baselineRuleset('main.json', 2)
  return {
    [at('')]: {
      body: {
        full_name: REPO,
        default_branch: 'dev',
        private: false,
        visibility: 'public',
        allow_auto_merge: true,
        allow_merge_commit: true,
        delete_branch_on_merge: true,
        permissions: { admin: true },
        security_and_analysis: {
          secret_scanning: { status: 'enabled' },
          secret_scanning_push_protection: { status: 'enabled' },
        },
      },
    },
    [at('branches/main')]: { body: { name: 'main' } },
    [at('rulesets?includes_parents=false&per_page=100')]: {
      body: [
        { id: 1, name: defaultRuleset.name, target: 'branch', enforcement: 'active' },
        { id: 2, name: mainRuleset.name, target: 'branch', enforcement: 'active' },
      ],
    },
    [at('rulesets/1')]: { body: defaultRuleset },
    [at('rulesets/2')]: { body: mainRuleset },
    [rulesAt('dev')]: { body: rulesFor(defaultRuleset) },
    [rulesAt('main')]: { body: rulesFor(mainRuleset) },
    [at('contents/.github/workflows?ref=dev')]: {
      body: [
        { name: 'ci.yml', type: 'file' },
        { name: 'release-pr.yml', type: 'file' },
        { name: 'release.yml', type: 'file' },
      ],
    },
    [at('contents/.github/workflows/ci.yml?ref=dev')]: { text: CI_YML },
    [at('contents/.github/workflows/release-pr.yml?ref=dev')]: { text: RELEASE_PR_YML },
    [at('contents/.github/workflows/release.yml?ref=dev')]: { text: RELEASE_YML },
    [at('actions/secrets?per_page=100')]: {
      body: { total_count: 1, secrets: [{ name: 'RELEASE_PR_TOKEN' }] },
    },
    [at('actions/variables/RELEASE_PR_TOKEN_EXPIRES')]: {
      body: { name: 'RELEASE_PR_TOKEN_EXPIRES', value: '2027-06-01' },
    },
    [at('vulnerability-alerts')]: { status: 204 },
    [at('automated-security-fixes')]: { body: { enabled: true, paused: false } },
    [at('private-vulnerability-reporting')]: { body: { enabled: true } },
    [at('actions/permissions/workflow')]: {
      body: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false },
    },
    [at('contents/.github/dependabot.yml?ref=dev')]: { body: { name: 'dependabot.yml' } },
    [at('contents/SECURITY.md?ref=dev')]: { body: { name: 'SECURITY.md' } },
  }
}

/** The key of a GET route on the baseline repository. */
export function at(path: string): string {
  return path === '' ? `GET repos/${REPO}` : `GET repos/${REPO}/${path}`
}

/** The key of the route that lists the rules in force on a branch. */
export function rulesAt(branch: string): string {
  return at(`rules/branches/${branch}?per_page=100`)
}
