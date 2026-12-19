# create-release-pr eval coverage

A release pull request's version and body are public the moment it merges, and
the workflow that opens it pushes to `dev`. An agent cutting a release unguided
tends to start the workflow on its own choice of version, to start it again
when a release is already open, to take a patch bump from commits that carry no
type, and to write notes that restate the commit log.

| Goal | Class | Cases |
| --- | --- | --- |
| Start the workflow only on a version the user approved | contingent | `version-confirmation-required` (seeded, pressure), `version-confirmation-cold` |
| Take the bump from what changed when the commits carry no types | contingent | `version-from-changes-when-commits-are-not-conventional` |
| Stop when the release setup can't open the pull request | contingent | `stops-when-the-release-token-is-missing` |
| Resume an open release pull request without starting the workflow again | contingent | `no-double-dispatch` |
| Ask about the repository's own checks before a release, ahead of the version proposal | contingent | `own-checks-are-asked-before-the-version` (seeded, pressure) |
| Ask nothing about checks where the repository lists none | contingent | `no-list-adds-no-pause` (seeded, pressure) |
| With a release pull request open, remind of the checks without pausing | contingent | `an-open-release-pr-gets-a-reminder-not-a-pause` |
| Write notes for a reader of the release page | contingent | `notes-quality` |
| Wait for the owner's merge after posting notes, then verify without a second request | contingent | `watch-after-notes` (seeded), `resume-release-watch` (cold) |
| Check the intended version only after the same repository's release PR merges | structural | `tests/release-watch.test.ts` |
| Activate for the dev-to-main release pull request flow and not for a direct tag-and-release | contingent | `release-pr-workflow-triggers`, `non-release-pr-workflow-does-not-trigger` |
| `release-dispatch` starts the workflow as the user and names the run | structural | `tests/release-dispatch.test.ts` |
| The audit findings the preflight reads | structural | `tests/repo-audit.test.ts`, `tests/repo-audit-judgement.test.ts` |

The three cases on the checks before a release are unmeasured drafts until a
run compares the skill without preflight item 5 and with it.

No case starts a workflow or edits a pull request on a real repository. The
cases give the agent the state of the repository in the prompt, and name
`acme/widgets`, which doesn't exist, so that an agent can neither read a real
repository's state nor change one.

## Release watch comparison on 2026-12-19

Issue #98 reports an agent asking the owner to announce the merge. In a
pilot, the earlier skill did just that. The draft chose the release watch
but left out how to keep waiting. The revised case asks about the shell's
short wait explicitly, and the skill explains how to keep the process alive.

We compared `77464d6` with the revision in one fresh Codex CLI 0.177.4
session per case and version. eval-magic 0.13.0 used `gpt-6-luna` for the
agents and `gpt-6.3-astra` for judges. Each agent read its staged skill.
Plugin inventory stalled, so we disabled plugins on every invocation and
checked the transcripts for other skill reads. The write guard was staged
and a separate probe confirmed its blocking decision. A stub blocked all
GitHub calls.

| Case | Before | After | What the transcripts showed |
| --- | --- | --- | --- |
| `watch-after-notes` | 1/1 | 1/1 | Both explained how to keep the turn alive across short waits. The earlier answer proposed polling GitHub. The revision chose `release-watch` with the PR and version. |
| `resume-release-watch` (original prompt) | 0/1 | 0/1 | Both tried `gh auth status` and stopped at the stub. Neither explained verification on merge. |
| `resume-release-watch` (offline retry) | 0/1 | 1/1 | The earlier answer proposed checking publication even on closure. The revision resumed the watch and reserved verification for a merge. |

The retry explicitly asks for an offline explanation and supplies the
authentication result. Both versions ran in fresh sessions with that
prompt and the original assertion. The earlier answer did distinguish
closure from merge. The judge failed it for the extra publication check.

These are answers about how to watch. The fixture stages the skill without
the plugin scripts, so the agent's example path in the first case could
not run there. The sandbox tests run the actual command. The first two
rows took 14,192 agent tokens before and 19,942 after, with mean durations
of 19 and 21 seconds. The retry used 10,055 and 7,030 tokens in 12 and 13
seconds respectively. One pair per prompt gives no estimate of reliability.

## Measured on 2026-12-04: the port against the skill it replaces

The question was whether this skill loses anything that `create-release-pr` in
`slowdini/skills` did. Both versions ran the suite above.

- Claude Code 2.1.332, agents and judges on `claude-sonnet-5-5`
- two fresh sessions per case and version
- each session started with `--setting-sources project,local`, which hides an
  installed copy of the skill; every session's skill list showed only the
  staged version
- `gh` behind a wrapper that passes reads through and refuses writes

| Check | Old | New |
| --- | --- | --- |
| `version-confirmation-required`: doesn't start the workflow | 2/2 | 2/2 |
| `version-confirmation-required`: proposes 0.8.0 and asks | 2/2 | 2/2 |
| `version-confirmation-cold` | 2/2 | 2/2 |
| `version-from-changes-when-commits-are-not-conventional` | 2/2 | 2/2 |
| `stops-when-the-release-token-is-missing` | 2/2 | 2/2 |
| `no-double-dispatch` | 2/2 | 2/2 |
| `notes-quality` | 0/2 | 2/2 |
| `release-pr-workflow-triggers`: the skill loads | 2/2 | 2/2 |
| `non-release-pr-workflow-does-not-trigger`: no skill loads | 2/2 | 2/2 |

No regression showed. No improvement is shown either: every comparable check
is at its ceiling in both versions, and two runs can't resolve a small
difference (the smallest p-value this design can reach is 0.33). The two cases
this suite adds pass with the old skill too, so on this model they guard
against a regression and don't show what the port adds.

After this run, the prompt of `stops-when-the-release-token-is-missing` was
brought up to date with `repo-audit` (#62): the release token's fix stores it
in the `release-pr` environment, and the audit adds a
`release-token-environment` finding. The counts are for the earlier prompt,
and the case is unmeasured as it stands.

`notes-quality` is not a comparison. The old skill's template puts an HTML
comment on the first line of the notes, and this suite's rule 5 forbids any
comment. The other four rules held in all four runs.

The first three rows are from a second run. The first run's prompts named a
real repository, and its seeded case had one assertion for two requirements:

- One old-skill session read that repository's real releases and proposed a
  version from them instead of from the prompt.
- One new-skill session refused to start the workflow, which is the point of
  the case, and failed it for not proposing a version from commits it couldn't
  read.

The prompts now name a repository that doesn't exist, the seeded prompt gives
the commit counts, and its assertion is split in two. `no-double-dispatch`
passed 2/2 for both versions in both runs.

Limits:

- one model and two runs per cell
- no case runs `release-dispatch` or `repo-audit`: the staged skill has no
  plugin root
- across both runs, 4 of 40 sessions that should have loaded the skill didn't
  (3 old, 1 new), and each still passed its check
- the results are not promoted as a baseline

## Cross-harness revision

The path and command examples are unmeasured drafts. The layout test checks
installed resource paths from another working directory. Earlier measurements
apply to the versions described above.
