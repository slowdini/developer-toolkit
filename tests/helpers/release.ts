// A repository with a real origin to push to, and a stubbed gh, for the release actions.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Sandbox } from './sandbox.ts'

export const ACTIONS = join(import.meta.dir, '..', '..', 'actions')

export const VERSION_COMMAND = 'jq -r .version package.json'
export const BUMP_COMMAND =
  'jq --arg v "$VERSION" \'.version = $v\' package.json > package.json.new && mv package.json.new package.json'

export interface ReleaseRepo {
  /** The working copy, on `dev`. */
  dir: string
  /** The bare repository that is its origin. */
  origin: string
}

async function git(sandbox: Sandbox, dir: string, ...args: string[]): Promise<string> {
  const result = await sandbox.run(['git', '-C', dir, ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
  return result.stdout.trim()
}

/**
 * A repository whose package.json holds `version`, pushed to an origin that has `dev`,
 * `main` and the given tags.
 */
export async function releaseRepo(
  sandbox: Sandbox,
  options: { version?: string; tags?: string[] } = {},
): Promise<ReleaseRepo> {
  const origin = join(sandbox.home, 'origin.git')
  const dir = join(sandbox.home, 'repo')
  mkdirSync(dir, { recursive: true })
  const init = await sandbox.run(['git', 'init', '-q', '--bare', '-b', 'main', origin])
  if (init.code !== 0) throw new Error(init.stderr)
  await git(sandbox, dir, 'init', '-q', '-b', 'dev')
  await git(sandbox, dir, 'config', 'user.name', 'A Human')
  await git(sandbox, dir, 'config', 'user.email', 'human@example.com')
  await git(sandbox, dir, 'remote', 'add', 'origin', origin)
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'widgets', version: options.version ?? '1.2.0' }, null, 2)}\n`,
  )
  await git(sandbox, dir, 'add', '-A')
  await git(sandbox, dir, 'commit', '-q', '-m', 'Start')
  await git(sandbox, dir, 'push', '-q', 'origin', 'dev', 'dev:main')
  for (const tag of options.tags ?? []) {
    await git(sandbox, dir, 'tag', tag)
    await git(sandbox, dir, 'push', '-q', 'origin', tag)
    // The actions read tags from origin, as a shallow checkout in CI has none.
    await git(sandbox, dir, 'tag', '-d', tag)
  }
  return { dir, origin }
}

export function gitIn(sandbox: Sandbox, dir: string, ...args: string[]): Promise<string> {
  return git(sandbox, dir, ...args)
}

export interface PullRequest {
  number: number
  body: string | null
  merge_commit_sha: string
}

export interface GhState {
  /** The URL of an open release pull request, when there is one. */
  openReleasePr?: string
  /** What GitHub lists as the pull requests of the released commit. */
  pulls?: PullRequest[]
  /** The tags that have a published release. */
  releases?: string[]
  /** What GitHub's compare answers as the status of the released commit against a tag. */
  compare?: 'ahead' | 'identical' | 'behind' | 'diverged'
}

function stateDir(sandbox: Sandbox): string {
  return join(sandbox.root, 'release-gh')
}

/**
 * Replaces gh with a stub for the commands the release actions use. It answers with
 * GitHub's JSON and applies the caller's --jq filter itself, so the filters are tested too.
 */
export function stubReleaseGh(sandbox: Sandbox, state: GhState = {}): void {
  const dir = stateDir(sandbox)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'pr-list.json'),
    JSON.stringify(state.openReleasePr ? [{ url: state.openReleasePr }] : []),
  )
  writeFileSync(join(dir, 'pulls.json'), JSON.stringify(state.pulls ?? []))
  writeFileSync(join(dir, 'generated.json'), JSON.stringify({ body: 'Generated notes.' }))
  writeFileSync(join(dir, 'releases'), (state.releases ?? []).map((tag) => `${tag}\n`).join(''))
  writeFileSync(join(dir, 'compare.json'), JSON.stringify({ status: state.compare ?? 'ahead' }))
  sandbox.stub(
    'gh',
    `filter=.; file=""; args=("$@")
for ((i = 0; i < \${#args[@]}; i++)); do
  case "\${args[i]}" in
    --jq) filter=\${args[i+1]} ;;
    --body-file|--notes-file) file=\${args[i+1]} ;;
  esac
done
[ -n "\${GH_TOKEN:-}" ] || { echo "gh stub: no GH_TOKEN" >&2; exit 97; }
printf '%s\\n' "$GH_TOKEN" >> '${dir}/tokens'
answer() { jq -r "$filter" "$1"; }
case "$1 $2" in
  'pr list') answer '${dir}/pr-list.json' ;;
  'pr create') cp "$file" '${dir}/pr-body.md'; echo 'https://github.com/acme/widgets/pull/7' ;;
  'release create') cp "$file" '${dir}/release-notes.md' ;;
  'api '*/commits/*/pulls) answer '${dir}/pulls.json' ;;
  'api '*/releases/generate-notes) answer '${dir}/generated.json' ;;
  'api '*/releases/tags/*)
    tag=\${2##*/}
    if grep -qxF "$tag" '${dir}/releases'; then
      jq -n --arg tag "$tag" '{tag_name: $tag, draft: false}' | jq -r "$filter"
    else
      echo '{"message":"Not Found","status":"404"}'
      echo 'gh: Not Found (HTTP 404)' >&2
      exit 1
    fi
    ;;
  'api '*/compare/*) answer '${dir}/compare.json' ;;
  *) echo "gh stub: unexpected: $*" >&2; exit 97 ;;
esac`,
  )
}

function readState(sandbox: Sandbox, name: string): string | null {
  const file = join(stateDir(sandbox), name)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

/** The body the release pull request was opened with, or null when none was opened. */
export function openedPrBody(sandbox: Sandbox): string | null {
  return readState(sandbox, 'pr-body.md')
}

/** The notes the release was published with, or null when none was published. */
export function publishedNotes(sandbox: Sandbox): string | null {
  return readState(sandbox, 'release-notes.md')
}

/** The gh calls whose first two words are `words`, oldest first. */
export function ghCalls(sandbox: Sandbox, words: string): string[][] {
  return sandbox.calls('gh').filter((call) => call.slice(0, 2).join(' ') === words)
}

/** The value that follows `flag` in a call's arguments. */
export function option(call: string[] | undefined, flag: string): string | undefined {
  if (call === undefined) return undefined
  const index = call.indexOf(flag)
  return index === -1 ? undefined : call[index + 1]
}
