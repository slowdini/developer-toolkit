---
name: verify-release
description: Use when a release pull request has merged, or a release was cut, and it has to be confirmed that the release went all the way through — the tag, the published GitHub release and its notes, the package registry, leftover draft releases, or `main` holding changes that `dev` lacks.
---

# Verify a release

`<plugin>` is the absolute directory two levels above this skill's directory.
Substitute it in paths below. Keep the target repository as your working directory.
Where skills have no namespace, use the name after `:` in `plugin:skill`.

Merging a release pull request into `main` starts the repository's release
workflow, which tags the version and publishes the GitHub release with the pull
request's body as its notes. Any of those steps can fail without anyone
noticing. `release-check` reads where the release stands and reports each thing
it looked at as a finding.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Guardrails

- The check reads, and so does this skill. Every fix starts with `manual:`:
  give the user the command. Publish or edit a release, or rerun a workflow,
  only when the user has seen the finding and tells you to make that fix. Never
  merge anything.
- A finding whose `ok` is `null` was not checked. Report it as not checked. It
  is neither a pass nor a problem.
- A draft release is not proof of a mistake. Some repositories draft a release
  on purpose before they tag it, and a deleted draft can't be brought back.
  Name the drafts and delete none: "clean up" is not the name of a draft.
- Report what the findings say. Don't call a release fine because its tag
  exists: the tag is one finding of seven.

## 1. Run the check

```sh
"<plugin>/scripts/release-check" [owner/repo] [--version X.Y.Z]
```

Without `owner/repo` it takes the repository of the current directory. Without
`--version` it checks the version that is on `main`, or the highest `vX.Y.Z`
tag when it can't read that version. It runs `gh` as the user, also in a
session where `gh` otherwise acts as the bot, because draft releases are
visible only to someone who can push.

It prints `{repo, version, tag, workflow, findings}`. `workflow` is the file of
the workflow that publishes the release. If it fails instead, report its
message and stop: it says what it couldn't read.

## 2. Allow for a workflow that is still running

The release workflow needs a minute or more after the merge, and a registry
shows a new version a little after that. When `version-tagged`,
`release-published` or `registry-version` is `false` and the pull request
merged in the last few minutes, look at the run before reporting a failure.
Use the report's `repo` for `REPO` and `workflow` for `WORKFLOW` in each command.

```sh
gh run list --repo "REPO" --workflow WORKFLOW --limit 3
```

- Still running: wait with `gh run watch RUN_ID --repo "REPO" --exit-status`,
  then run the check again.
- Failed: read `gh run view RUN_ID --repo "REPO" --log-failed` and put the
  step that failed and its error in the report.
- No run for the merge commit: say so. The workflow never started.

## 3. Report

Say which release was checked: the repository, the version and the tag. Then:

- the number of findings that hold, in one line
- each finding that is `false`, with its summary and its fix
- the findings that were not checked, with the reason from their summary

| Finding | What a `false` means beyond its summary |
|---|---|
| `version-tagged`, `release-published` | The release workflow didn't finish. Add what its run shows. The user reruns it: `gh run rerun RUN_ID --repo "REPO" --failed`. |
| `notes-written` | Offer to draft the notes from the release pull request's commits. The user approves the text and puts it on the release with the fix's command. |
| `release-covers-main` | Something reached `main` outside a release, or a later release's workflow failed. List the commits with the command below. |
| `no-stray-drafts` | List the drafts by name. **PAUSE** and ask what they are before suggesting that any be deleted. |
| `registry-version` | The package wasn't published, or the registry hasn't caught up. The run's publish step says which. |
| `dev-has-main` | `dev` needs a merge of `main`, which goes through a pull request into `dev`. Offer to open it. |

The commits on `main` that the release doesn't cover:

```sh
gh api "repos/REPO/compare/TAG...main" --jq '.commits[].commit.message | split("\n")[0]'
```

When every finding holds or was not checked, say that the release went through
and name what wasn't checked.

## 4. Offer a full branch cleanup

A finished release is the time to clear out what its pull requests left
behind. Once the release went through, end the report with the offer, in one
line: whether to look for merged branches and leftover worktrees to delete.
On a yes, **REQUIRED:** `dtk-dev-tools:clean-up-branches`, for every branch. It
shows what can go and asks before it deletes anything. If unavailable,
name `dtk-dev-tools` as the missing prerequisite and leave all branches
alone. On a no, leave it.

- Offer it only in a clone of the repository that was checked.
- While a finding is `false`, the release isn't finished, and its fix comes
  first. Leave the offer out, and make it when a later check shows the fix.
- `no-stray-drafts` doesn't hold the offer back, because a draft can be there
  on purpose. Ask about the drafts first, and make the offer once the user has
  answered.
