---
name: create-release-pr
description: Use when preparing or cutting a release in a repository that ships through a dev-to-main release pull request and a release-pr.yml workflow — picking the next version, opening the release pull request, writing its release notes, or watching an existing release pull request for merge.
---

# Create a release pull request

`<plugin>` is the absolute directory two levels above this skill's directory.
Substitute it in paths below. Keep the target repository as your working directory.
Where skills have no namespace, use the name after `:` in `plugin:skill`.

`dev` collects changes and `main` is the release. The repository's
`release-pr.yml` workflow takes a `version`, raises the version on `dev` and
opens a `dev` to `main` pull request with a placeholder body. Merging that pull
request tags and publishes the release, and its body becomes the release notes.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Guardrails

- Get explicit approval for the exact version before starting the workflow.
  "You pick", "I trust you" and a request to hurry are not a version.
- Before proposing a version, get the owner's word on each check the
  repository lists before a release: done, or skipped on purpose. "You
  pick", "I trust you", a request to hurry and silence are not an answer.
- Get explicit approval for the complete release-note body before editing the
  pull request. Its body becomes public when the pull request merges.
- Never merge the release pull request. That decision is the user's.
- While a release pull request is open, never start the workflow again. It
  would push a second version commit and then fail.
- `gh` has to work. If `command -v gh` or `gh auth status` fails, say how to
  fix it and stop.

## Checklist

Before starting, copy the checklist into the task tracker or, if unavailable,
track it in the conversation.

- [ ] Preflight: the repository, its release setup, an open release pull request, changes to release, its own checks before a release
- [ ] Propose the version and get it approved
- [ ] Start the workflow and wait for the pull request
- [ ] Draft the release notes and get them approved
- [ ] Post the approved notes and check the stored body
- [ ] Watch for the user's merge and verify the release

## 1. Preflight

1. Resolve the repository once:
   `gh repo view --json nameWithOwner --jq .nameWithOwner`. If the
   current directory is not a clone, **PAUSE** and ask for `owner/repo`. Use that
   `owner/repo` in place of `REPO` in every command.
   When asked only to resume a release watch, use the existing PR number
   and version and go straight to section 6. Read its title if needed.
2. Check the release setup with `"<plugin>/scripts/repo-audit" "REPO"`.
   Read these findings and leave the rest to
   `dtk-maintainer-tools:set-up-repo`:

   | Finding | When it is `false` |
   |---|---|
   | `release-workflows` | If the summary names `release-pr.yml`, stop: there is no workflow to start, and `set-up-repo` installs it. If it names only `release.yml`, say that nothing here is known to publish the release when the pull request merges, and go on. |
   | `release-token` | Stop. The workflow can't push or open its pull request. Give the user the finding's fix. |
   | `release-token-expiry` | If the summary says the token ran out, stop and give the fix. Otherwise mention the summary and go on. |

   A finding that is `null` was not checked and doesn't stop the release.
3. Find an open release pull request:
   `gh pr list --repo "REPO" --base main --head dev --state open --json number,title,url,body`.
   - None: continue with the full workflow.
   - Its body contains `release-notes:todo` or `Replace this paragraph`: the
     notes are still to write. Record the pull request and skip sections 2
     and 3.
   - Any other body: the notes are written. **PAUSE** and ask whether to revise
     them or stop.
4. Check that `dev` is ahead:
   `gh api "repos/REPO/compare/main...dev" --jq .ahead_by`. Stop if it is `0`.
5. Read the checks the repository lists before a release. They are in
   `RELEASE.md` on `dev`, read from GitHub also in a clone, which may be on
   another branch:
   `gh api "repos/REPO/contents/RELEASE.md?ref=dev" -H "Accept: application/vnd.github.raw"`.
   A 404 means there are none. Any other failure is not an answer: report it
   and **PAUSE** instead of going on as if there were none. The checks are
   the top-level list items (`-`,
   `*`, `+` or `1.`, with or without a `[ ]` box) under a heading
   `Before a release`, at any level and matched without regard to case, up
   to the next heading of the same or a higher level. Lines nested under an
   item belong to it, and prose is not a check. With no such section, or no
   list item in it, go on and don't mention checks.
   - A release pull request is open (item 3): the workflow has run, so the
     checks can no longer come first. Don't pause. List them as a reminder in
     what you report next, and go on.
   - Otherwise **PAUSE**: list every check, in the file's words and order, and
     ask which are done. Go on once the owner has said of each one that it is
     done or skipped on purpose; "all done" answers for all of them. Ask no
     reason for a skip, and keep the checks out of the version proposal and
     the release notes. Don't make a check yourself unless the owner asks:
     they are the owner's to confirm.

## 2. Propose and confirm the version

The current version is the tag of the latest release:

```sh
gh release list --repo "REPO" --limit 1 --json tagName --jq '.[0].tagName'
```

Strip the leading `v`. If there is no release, use the newest tag of the form
`vX.Y.Z` from `gh api "repos/REPO/tags" --jq '.[].name'`; a moving tag such as
`v1` doesn't count. If neither exists, **PAUSE** and ask for the current
version.

Fetch the commit headers:

```sh
gh api "repos/REPO/compare/main...dev" --jq '.commits[].commit.message | split("\n")[0]'
```

Leave out merge commits, merges of `main` back into `dev`, and version bumps.
Then see how many of the rest follow Conventional Commits: a header that starts
with `type:` or `type(scope):`, with an optional `!` before the colon.

**Most of them do.** Count the signals and take the highest bump. Breaking
changes also show in commit bodies:

```sh
gh api "repos/REPO/compare/main...dev" --jq '[.commits[].commit.message | select(test("^[a-z]+(\\([^)]*\\))?!:|BREAKING CHANGE"))] | length'
```

| Signal | Bump before 1.0.0 | Bump from 1.0.0 |
|---|---:|---:|
| Breaking: `!` or `BREAKING CHANGE` | minor | major |
| `feat` | minor | minor |
| `fix`, `perf`, or maintenance only | patch | patch |

**Most of them don't.** The headers carry no signal, so read what changed. Get
the changed files with
`gh api "repos/REPO/compare/main...dev" --jq '.files[].filename'` and read the
diffs of the ones users touch: commands, options, configuration, output,
public interfaces, documentation of behavior. Classify each change by its
effect, with the same table:

- Breaking: something a user relies on was removed, was renamed, or means
  something else.
- Feature: a user can do something they couldn't before.
- Everything else is a fix or maintenance.

Say in the proposal that the commits don't follow the convention and that the
bump rests on reading the changes.

**Present** the current version, the signals with their counts, the two to four
changes that drive the bump, and the proposed bare `X.Y.Z`. If the user named a
version, compare it with the evidence and say where they differ. **PAUSE** and
ask them to approve the version or name another.

## 3. Start the workflow and wait

Skip this section when a placeholder pull request already exists.

1. Start the workflow:

   ```sh
   "<plugin>/scripts/release-dispatch" --repo "REPO" X.Y.Z
   ```

   It prints the run's `run_id` and `url`. It runs `gh` as the user, also in a
   session where `gh` otherwise acts as the bot, because the bot may not start
   workflows. If it says the workflow was started and the run didn't show up,
   don't run it again: find the run with
   `gh run list --repo "REPO" --workflow release-pr.yml --limit 3`.
2. Wait with `gh run watch RUN_ID --repo "REPO" --exit-status --interval 10`.
   After about five minutes, report the run's URL and **PAUSE** to ask whether
   to keep waiting.
3. On failure, summarize
   `gh run view RUN_ID --repo "REPO" --log-failed`, include the run's URL, and
   stop. Say whether the log shows the version commit reaching `dev` before the
   failure: if it did, `dev` already has the new version, the workflow would
   now refuse that version, and the pull request has to be opened by hand.
4. On success, find the pull request and report it:
   `gh pr list --repo "REPO" --base main --head dev --state open --json number,url,title --limit 1`.

## 4. Draft and approve the release notes

Read [the release-note template](assets/release-notes-template.md). Draft from
the commit headers of section 2 and the pull request's file list from
`gh pr diff N --repo "REPO" --name-only`. Fetch a commit's body or diff only
when its header and the file names don't explain the change.

Present the complete proposed body, then **PAUSE** for review. Revise until the
user explicitly approves it. Don't edit the pull request before that.

## 5. Put the notes on the pull request

1. Write the approved body to a temporary file and run
   `gh pr edit N --repo "REPO" --body-file FILE`.
2. Read the stored body back with `gh pr view N --repo "REPO" --json body`. It
   has to be the approved text, with no `release-notes:todo` left in it: while
   that marker is there, the release gets GitHub's generated notes instead.
   If the stored body differs, stop and report the difference.

## 6. Watch for the merge

Once the notes match, give the user the URL. They merge with a merge commit
when the checks pass. Start the watch immediately. No further approval or
message from them is needed for verification.

The workflow opened this PR as the user, even in a bot session. Use only
this read-only watch. A feedback monitor can miss the merge. Leave reviews,
checks, auto-merge and the `dev` branch alone.

```sh
"<plugin>/scripts/release-watch" --repo "REPO" --version X.Y.Z N
```

Use the installed plugin's absolute path. The target repo may have no
`scripts/release-watch`. Use the approved version, or on resumption the
version from `Release vX.Y.Z`. If neither is known, ask for the version.

Tell the user how you'll keep watching through merge and verify afterwards.
Keep the two-day default unless the user or a hard session deadline limits it.

- If the shell returns a handle, **stay in this turn and wait on that same
  process** across short or empty waits. A limit on one wait never becomes
  `--timeout`. Don't detach the process or restart the watch.
- Use the background only when the harness guarantees that the command's
  exit will wake the agent across turns.

Act on the report once.

- `merged` includes the first `release-check` report. **REQUIRED:** continue
  with `dtk-maintainer-tools:verify-release` using that report and `merge_sha`.
  Publishing may still be running. Leave cleanup to that skill.
- `closed` means closed without merging. Report it and stop.
- `disabled` means `agent-pr.watch` is `off`. The script read the PR once.
  On `disabled`, `timeout`, interruption or error, say why the watch ended
  and that nothing is watching now. If the error confirms a merge but the
  check failed to run, continue with `dtk-maintainer-tools:verify-release`
  for that version and commit.
