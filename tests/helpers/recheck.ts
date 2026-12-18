// Fixtures for the actions that run a pull request's checks again when its base moves.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Sandbox } from './sandbox.ts'

export const ACTIONS = join(import.meta.dir, '..', '..', 'actions')

async function git(sandbox: Sandbox, dir: string, ...args: string[]): Promise<string> {
  const result = await sandbox.run(['git', '-C', dir, ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
  return result.stdout.trim()
}

export function gitIn(sandbox: Sandbox, dir: string, ...args: string[]): Promise<string> {
  return git(sandbox, dir, ...args)
}

export interface PullRequestCheckout {
  /** Where the workflow checked the pull request out, as actions/checkout does. */
  dir: string
  /** The pull request's head commit. */
  head: string
  /** The merge commit GitHub made when the run started, which the checkout holds. */
  merge: string
  /** The tip of `dev` now, after another pull request merged. */
  base: string
}

/**
 * A pull request from `feature` into `dev`, checked out at the merge commit GitHub made
 * for it, after which `dev` moved on. With `conflict`, the commit `dev` moved on with
 * changes the line the pull request changes.
 */
export async function movedBaseCheckout(
  sandbox: Sandbox,
  options: { shallow?: boolean; conflict?: boolean } = {},
): Promise<PullRequestCheckout> {
  const origin = join(sandbox.home, 'origin.git')
  const work = join(sandbox.home, 'work')
  const dir = join(sandbox.home, 'checkout')
  const init = await sandbox.run(['git', 'init', '-q', '--bare', '-b', 'dev', origin])
  if (init.code !== 0) throw new Error(init.stderr)

  mkdirSync(work, { recursive: true })
  mkdirSync(dir, { recursive: true })
  await git(sandbox, work, 'init', '-q', '-b', 'dev')
  await git(sandbox, work, 'config', 'user.name', 'A Human')
  await git(sandbox, work, 'config', 'user.email', 'human@example.com')
  await git(sandbox, work, 'remote', 'add', 'origin', origin)
  writeFileSync(join(work, 'shared.txt'), 'one\n')
  await git(sandbox, work, 'add', '-A')
  await git(sandbox, work, 'commit', '-q', '-m', 'Start')
  await git(sandbox, work, 'push', '-q', 'origin', 'dev')

  await git(sandbox, work, 'switch', '-q', '-c', 'feature')
  writeFileSync(join(work, 'feature.txt'), 'feature\n')
  if (options.conflict) writeFileSync(join(work, 'shared.txt'), 'feature\n')
  await git(sandbox, work, 'add', '-A')
  await git(sandbox, work, 'commit', '-q', '-m', 'Add the feature')
  await git(sandbox, work, 'push', '-q', 'origin', 'feature')
  const head = await git(sandbox, work, 'rev-parse', 'HEAD')

  // GitHub's merge commit for the pull request, made when the run started.
  await git(sandbox, work, 'switch', '-q', '--detach', 'dev')
  await git(sandbox, work, 'merge', '-q', '--no-ff', '--no-edit', 'feature')
  const merge = await git(sandbox, work, 'rev-parse', 'HEAD')
  await git(sandbox, work, 'push', '-q', 'origin', 'HEAD:refs/pull/1/merge')

  // Another pull request merges, and dev moves on.
  await git(sandbox, work, 'switch', '-q', 'dev')
  writeFileSync(join(work, 'other.txt'), 'other\n')
  if (options.conflict) writeFileSync(join(work, 'shared.txt'), 'other\n')
  await git(sandbox, work, 'add', '-A')
  await git(sandbox, work, 'commit', '-q', '-m', 'Merge another pull request')
  await git(sandbox, work, 'push', '-q', 'origin', 'dev')
  const base = await git(sandbox, work, 'rev-parse', 'HEAD')

  // What actions/checkout does on a pull_request run: fetch the merge ref, at depth 1
  // unless the workflow asks for the whole history.
  await git(sandbox, dir, 'init', '-q')
  await git(sandbox, dir, 'remote', 'add', 'origin', `file://${origin}`)
  const depth = options.shallow === false ? [] : ['--depth', '1']
  await git(
    sandbox,
    dir,
    'fetch',
    '-q',
    '--no-tags',
    ...depth,
    'origin',
    '+refs/pull/1/merge:refs/remotes/pull/1/merge',
  )
  await git(sandbox, dir, 'checkout', '-q', '--detach', 'refs/remotes/pull/1/merge')

  return { dir, head, merge, base }
}

export const THIS_RUN = 900

export interface PrRun {
  id: number
  runNumber: number
  status: 'queued' | 'in_progress' | 'completed'
  /** When the run's latest attempt started. */
  startedAt: string
  /** How many times GitHub still reports the run as going after it is cancelled. */
  pollsToStop?: number
  /** The run keeps going however long the action waits. */
  neverStops?: boolean
  /** GitHub refuses to re-run it. */
  refuseRerun?: boolean
}

export interface RecheckState {
  /** When this run, the one the push started, started. */
  pushedAt: string
  /** The open pull requests into the base. `repo` is the head's repository. */
  pulls?: { number: number; sha: string; repo?: string }[]
  /** The pull_request runs of the workflow, by head commit. 'error' fails the lookup. */
  runs?: Record<string, PrRun[] | 'error'>
  /** Listing the pull requests fails. */
  listFails?: boolean
}

function recheckDir(sandbox: Sandbox): string {
  return join(sandbox.root, 'recheck-gh')
}

/**
 * Replaces gh with a stub for the REST calls recheck-pull-requests makes. It answers with
 * GitHub's JSON, applies the caller's --jq filter itself, and keeps each run's status, so
 * a run that is still going can't be re-run, as on GitHub.
 */
export function stubRecheckGh(sandbox: Sandbox, state: RecheckState): void {
  const dir = recheckDir(sandbox)
  mkdirSync(join(dir, 'runs'), { recursive: true })
  writeFileSync(
    join(dir, 'this-run.json'),
    JSON.stringify({ id: THIS_RUN, run_started_at: state.pushedAt }),
  )
  writeFileSync(
    join(dir, 'pulls.json'),
    JSON.stringify(
      (state.pulls ?? []).map((pull) => ({
        number: pull.number,
        head: { sha: pull.sha, repo: { full_name: pull.repo ?? 'acme/widgets' } },
      })),
    ),
  )
  if (state.listFails) writeFileSync(join(dir, 'list-fails'), '')
  for (const [sha, runs] of Object.entries(state.runs ?? {})) {
    if (runs === 'error') {
      writeFileSync(join(dir, `runs-${sha}.error`), '')
      continue
    }
    const listed = runs.map((run) => ({
      id: run.id,
      run_number: run.runNumber,
      event: 'pull_request',
      status: run.status,
      run_started_at: run.startedAt,
      html_url: `https://github.com/acme/widgets/actions/runs/${run.id}`,
    }))
    writeFileSync(join(dir, `runs-${sha}.json`), JSON.stringify({ workflow_runs: listed }))
    for (const run of runs) {
      writeFileSync(join(dir, 'runs', `${run.id}.status`), run.status)
      const polls = run.neverStops ? 1000000 : (run.pollsToStop ?? 0)
      writeFileSync(join(dir, 'runs', `${run.id}.polls`), String(polls))
      if (run.refuseRerun) writeFileSync(join(dir, 'runs', `${run.id}.refuse`), '')
    }
  }
  sandbox.stub(
    'gh',
    `filter=.; method=GET; path=""; args=("$@")
for ((i = 1; i < \${#args[@]}; i++)); do
  case "\${args[i]}" in
    --jq) filter=\${args[i+1]}; i=$((i + 1)) ;;
    -X|--method) method=\${args[i+1]}; i=$((i + 1)) ;;
    --paginate) ;;
    *) [ -n "$path" ] || path=\${args[i]} ;;
  esac
done
[ "$1" = api ] || { echo "gh stub: unexpected: $*" >&2; exit 97; }
[ -n "\${GH_TOKEN:-}" ] || { echo "gh stub: no GH_TOKEN" >&2; exit 97; }
d='${dir}'
refuse() { echo "{\\"message\\":\\"$1\\"}"; echo "gh: $1 (HTTP $2)" >&2; exit 1; }
case "$method $path" in
  "GET repos/acme/widgets/actions/runs/${THIS_RUN}") jq -r "$filter" "$d/this-run.json" ;;
  'GET repos/acme/widgets/pulls?'*)
    [ ! -e "$d/list-fails" ] || refuse 'Server Error' 500
    jq -r "$filter" "$d/pulls.json" ;;
  'GET repos/acme/widgets/actions/workflows/ci.yml/runs?'*)
    sha=$(printf '%s' "$path" | sed -n 's/.*head_sha=\\([0-9a-z]*\\).*/\\1/p')
    [ ! -e "$d/runs-$sha.error" ] || refuse 'Server Error' 500
    if [ -e "$d/runs-$sha.json" ]; then jq -r "$filter" "$d/runs-$sha.json"
    else jq -r "$filter" <<< '{"workflow_runs":[]}'; fi ;;
  'POST repos/acme/widgets/actions/runs/'*/cancel)
    id=\${path#repos/acme/widgets/actions/runs/}; id=\${id%/cancel}
    [ "$(cat "$d/runs/$id.status")" != completed ] || refuse 'Cannot cancel a workflow run that is completed.' 409
    echo cancelling > "$d/runs/$id.status" ;;
  'GET repos/acme/widgets/actions/runs/'*)
    id=\${path#repos/acme/widgets/actions/runs/}
    status=$(cat "$d/runs/$id.status")
    if [ "$status" = cancelling ]; then
      polls=$(cat "$d/runs/$id.polls")
      if [ "$polls" -gt 0 ]; then echo $((polls - 1)) > "$d/runs/$id.polls"; status=in_progress
      else status=completed; echo completed > "$d/runs/$id.status"; fi
    fi
    jq -n --argjson id "$id" --arg status "$status" '{id: $id, status: $status}' | jq -r "$filter" ;;
  'POST repos/acme/widgets/actions/runs/'*/rerun)
    id=\${path#repos/acme/widgets/actions/runs/}; id=\${id%/rerun}
    [ ! -e "$d/runs/$id.refuse" ] || refuse 'Resource not accessible by integration' 403
    [ "$(cat "$d/runs/$id.status")" = completed ] || refuse 'This workflow is already running' 403
    echo "$id" >> "$d/reran" ;;
  *) echo "gh stub: unexpected: $*" >&2; exit 97 ;;
esac`,
  )
}

/** The runs the action re-ran, in id order. */
export function reran(sandbox: Sandbox): number[] {
  const file = join(recheckDir(sandbox), 'reran')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b)
}
