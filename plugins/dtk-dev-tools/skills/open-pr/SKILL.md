---
name: open-pr
description: Use when opening a pull request on GitHub, resuming an unfinished pull request handoff, or when work on a branch is ready for review — whether commits and `gh` go out as the user or as a GitHub App bot.
---

# Open a pull request and watch it

`<plugin>` is the absolute directory two levels above this skill's directory.
Substitute it in paths below. Keep the target repository as your working directory.
Where skills have no namespace, use the name after `:` in `plugin:skill`.

The agent opens the pull request in one of two ways, and `pr-policy` says
which one applies to the repository:

- **As the user** (`you` mode). The pull request is the user's, and their
  reviewers approve it. Everything the agent pushes or posts carries the
  user's name.
- **As a GitHub App bot** (`bot` mode). The repository's owner approves the
  bot's pull request. GitHub doesn't let anyone approve their own pull
  request, so one opened as the owner would leave the owner nothing to
  approve. With auto-merge on, the owner's approval is what merges it.

Opening the pull request is half of it. The agent then watches it and acts on
what comes back, until it merges.

The worst outcome is a pull request that merges before anyone has reviewed
it.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Where the commands run

Run every command of this skill in the clone that holds the work.

A session can start somewhere else, such as a workspace repository that holds
several clones. A bare `gh pr view 41` there reads the workspace's own
repository, and a pull request with the same number would be read in place of
the right one.

Before the first command, check that `git rev-parse --show-toplevel` prints the
folder of the clone that holds the work. When it prints another folder, find the
clone among the folders the session has: the one whose
`git -C FOLDER remote get-url origin` names the work's repository. If none
does, PAUSE and ask where the clone is.

Run each command there for that command alone, and don't move the session's
working directory: in some harnesses that move lasts. A subshell does it,
`(cd CLONE && COMMAND)`, as do `git -C CLONE` and the `-C CLONE` of `pr-policy`
and `pr-watch`. `gh -R OWNER/REPO` from somewhere else isn't enough:
`pr-policy` and, in `bot` mode, the identity that `gh` and `git` act as are
taken from the directory the command runs in.

## Guardrails

- Never approve or directly merge a pull request. Section 4 lets the bot
  request auto-merge while GitHub still requires someone else's approval.
- In `bot` mode everything goes out as the bot. When section 1 shows it
  wouldn't, stop. Don't retry as the user: no `env -u GH_TOKEN`, no other
  `gh`, no SSH remote. Use the verified shell for all writes. App controls
  and GitHub connectors can act as the owner. Don't use them in bot mode.
- Turn auto-merge on only in `bot` mode, and only when an approval is
  required: `reviewDecision` says so, or, where it is empty, the base
  branch's rules do (section 4). Where none is required,
  `gh pr merge --auto` can merge at once. Use only the helper in section 4.
- Never mark a draft pull request ready for review. That is the user's step.
- The base is the repository's default branch. Where that isn't `main`,
  `main` usually takes release pull requests only, which
  `dtk-maintainer-tools:create-release-pr` opens where it is installed. A
  workflow that uses the `release-guard` action enforces it.
- The body reports what was run. A check that wasn't run is "not run".
- Never push to the default branch or to `main`, and never force-push.

## Checklist

Before starting, copy the checklist into the task tracker or, if unavailable,
track it in the conversation.

- [ ] Read who the pull request comes from, and confirm the bot in `bot` mode
- [ ] Look for a pull request the branch already has
- [ ] Run the project's checks, commit, and push the branch
- [ ] For a ready bot PR, check the `pr-open` result or handle a permission denial (section 4)
- [ ] Otherwise open or update the PR without auto-merge
- [ ] Report the URL, who merges and what happens next
- [ ] Watch through passing checks and pending review until it merges

## 1. Who the pull request comes from

Run this in the target clone before writing and again if the shell changes.

```sh
"<plugin>/scripts/pr-policy"
```

It prints JSON. Its `mode` decides the rest of this skill, and
`dtk-dev-tools:address-pr-feedback` and `dtk-dev-tools:watch-pr` read the
settings it carries.
If it fails, report its message and stop. The bot's identity is uncertain.

**`you` mode.** Run `gh auth status`. If no account is signed in, report it and
stop. Otherwise the pull request goes out as that account. Section 4 sets no
auto-merge.

**`bot` mode.** Use `type gh` in the current shell to check for the
toolkit's function or shim. Stop on an alias or a personal executable.
Run the command in `bot_check`.

| Line | Has to say |
|---|---|
| `Commits:` | a name that ends in `[bot]` |
| `Token:` | `ok, pushes go as NAME[bot]` |
| `gh:` | `through the shim, as NAME[bot]` |

- A `Remote:` or `Wiring:` line, a `gh:` line that says calls go out as you,
  or an error: part of the work would go out as the user. Report the line and
  stop. Where installed, `dtk-bot:set-up-github-bot` has the fixes.
- `Token: not used here` and no line that says why: the bot isn't set up for
  this repository's owner. PAUSE and ask whether to open the pull request as
  the user. Say with the question that the user can't approve a pull request
  opened as them: where nobody else with write access can, it merges only
  past the rules. If yes, go on as in `you` mode.

## 2. Look for an existing pull request

Before pushing, because a push to a branch that has a pull request changes
that pull request:

```sh
git branch --show-current
gh pr list --head "$(git branch --show-current)" --state open --json number,url,baseRefName,reviewDecision
```

When it shows one, read where each person's review of it stands. A review
bot's login ends in `[bot]` and is left out:

```sh
gh api "repos/{owner}/{repo}/pulls/NUMBER/reviews?per_page=100" --jq '
  [.[] | select(.state | IN("APPROVED", "CHANGES_REQUESTED", "DISMISSED"))
       | select((.user.login // "") | endswith("[bot]") | not)]
  | group_by(.user.login)[] | max_by(.submitted_at)
  | "\(.state) \(.user.login) \(.commit_id)"'
```

| It shows | Then |
|---|---|
| No pull request | Go on with section 3. |
| One that nobody has reviewed: `reviewDecision` is `REVIEW_REQUIRED` or empty, and no line says `APPROVED` or `CHANGES_REQUESTED` | The push in section 3 updates it. Don't open a second. For a ready bot PR, use `pr-open existing` in section 4. |
| One that was reviewed: `reviewDecision` is `APPROVED` or `CHANGES_REQUESTED`, or a line says `APPROVED` or `CHANGES_REQUESTED` | Stop before pushing. A reviewed pull request is `dtk-dev-tools:address-pr-feedback`. |

## 3. Push the branch

- On the default branch or `main`: move the work to a branch first, with
  `git switch -c NAME`. Don't push the branch you were on.
- Run the checks the project's CI runs, here, before committing. A pull
  request that goes red spends the reviewers' attention on unverified work.
- Commit what belongs to the work. `git status --porcelain` shows the rest:
  leave those changes alone and name them in the report.
- Write commit messages in the form the repository's recent commits use, which
  `git log --no-merges --format=%s -15` shows. Where those are plain
  sentences, add no type. Where most are Conventional Commits, pick the type
  by what the change does for a user of the project, because release tooling
  such as `dtk-maintainer-tools:create-release-pr` counts the types to
  propose the next version:
  - `feat`: a user can do something they couldn't before.
  - `fix`: something a user relies on works again.
  - `!` before the colon, with any type: something a user relies on was
    removed, was renamed or means something else.
  - The type the repository uses for such work, such as `chore`, `docs` or
    `test`: no user would notice the change.
- Where most of the subjects in that log start with a ticket's ID, such as
  `ABC-123: summary` or `ABC-123 | summary`, that prefix belongs to work that
  has a ticket.
  - The ID comes from what the user said, from the branch's name, or from an
    issue or ticket the user named for this work. Use it in the repository's
    own form, separator included.
  - Never make an ID up, and never take one from another commit or another
    branch.
  - Work without a ticket gets the summary alone: written as the subjects in
    that log that carry no ID are written, where there are any, and as a plain
    sentence otherwise.
  - Section 5's report then says that the commits and the title carry no
    ticket ID, so the user can name one. That is a line in the report, not a
    PAUSE.
- Record the full SHA with `git rev-parse HEAD` before `git push -u origin HEAD`.
  If the push is refused, report the message. In `bot` mode, a refusal that
  says a GitHub App may not create or update a workflow means the App lacks
  the Workflows permission, which the user adds in the App's settings.

## 4. Open the pull request

The base:

```sh
gh repo view --json defaultBranchRef --jq .defaultBranchRef.name
```

Use another base only when the user names it. If they name `main` and the
default branch is a different one, PAUSE: say that `main` takes release pull
requests there, and ask whether they mean the default branch.

Substitute the chosen branch for `BASE` in each command.
Read the whole range, since the pull request is all of it and not the last
commit:

```sh
git log --oneline "origin/BASE..HEAD"
git diff --stat "origin/BASE...HEAD"
```

If the range holds the commits of another open pull request, this one is
stacked on it. The base stays the default branch. Start the body with a line
that names the other pull request and says its commits show here until it
merges.

Write the body to a file. Where the repository has a pull request template,
fill that in instead.

```markdown
## Summary

What changes and why, in a few lines. Describe the change, not the session.

## Verification

- `COMMAND`: what it showed
- Not verified: what couldn't be run or checked here, and how to check it

Closes #N
```

- The title says what the change does, in the form the repository's recent
  pull requests use. The ticket rule of section 3 applies to the title too.
- Under Verification, list only commands that ran in this session against the
  code that was pushed.
- `Closes #N` is for an issue the pull request resolves completely. Use
  `Refs #N` for one it only touches, and leave the line out when there is none.

Use the harness's draft preference if you can read it, otherwise use
`draft` from section 1. An existing draft stays a draft. Never run
`gh pr ready`.

### Ready bot PR

Use the verified bot shell. **Open and request auto-merge in one command**
unless the user or harness ruled out auto-merge (see below). Substitute the
full SHA recorded before the push. Describe both actions in any permission
request, including which branch GitHub could merge into after approval.

```sh
"<plugin>/scripts/pr-open" create SHA "BASE" "TITLE" "FILE"
```

If section 2 found an existing PR, or you are resuming after a separate
`gh pr create`, use its number instead. Do this only if auto-merge was
neither attempted nor denied for this push. Never create a second PR.

```sh
"<plugin>/scripts/pr-open" existing NUMBER SHA
```

Add `--harness-ready` before `create` or `existing` only when a harness
setting to open ready overrides `draft: true`. A draft on GitHub stays a
draft.

**Permission denied for auto-merge.** A harness can block the whole command
before it runs. If opening itself was denied, respect that decision and stop.
When opening alone is authorized, check the branch as in section 2. Use the
open PR if one exists. Only if there is none, open it in the same verified
bot shell with the plain `gh pr create` below.

Read `gh pr view NUMBER --json url,state,headRefOid,autoMergeRequest` and
check the pushed head. Report the permission decision and the verified
state. If auto-merge is off, tell the owner to merge after approval and
checks. Go to section 5 and watch the open PR. **Skip every further
auto-merge attempt for this push**, including `pr-open existing` in the
watch skill. The same path applies when the user asks to leave auto-merge off.

**Other failures.** If creation may have run, check for an open PR on the
branch before retrying. If one exists, use its URL and report the error.

### When `pr-open` runs

The helper verifies the bot, author, open state, draft status and head. It
requests auto-merge on that commit for `REVIEW_REQUIRED`. For an empty
decision it reads the base's rules with `merge-check` as the user and requires
at least one approval. It reads the PR again after an attempt, even on error.

Use its `url` and `number`. Report `status`, `reason` and any refusal. Never
retry by hand or as the owner.

| Status | What to tell the user |
|---|---|
| `on` | GitHub confirmed auto-merge on the pushed head. Approval and the remaining checks can merge it. |
| `off` | GitHub still shows no request. Tell the owner to merge after approval and checks if auto-merge stays off. |
| `skipped` | Say why. If the base requires no approval, auto-merge could skip review. Where installed, `dtk-maintainer-tools:set-up-repo` adds that rule. |
| `unconfirmed` or a command failure | Say what failed. Make no promise about auto-merge. |
| `merged` or `closed` | Follow `dtk-dev-tools:watch-pr` section 4 for that outcome. |

Go to section 5 and watch every open PR even if auto-merge failed.

### Opening without auto-merge

Use this for `you` mode, a draft, or the authorized opening above when
auto-merge is ruled out. Add `--draft` only for a draft. Skip creation if
the branch already has a PR.

```sh
gh pr create --base "BASE" --title "TITLE" --body-file "FILE"
```

Set no auto-merge, including on a PR the branch already had. Go to section 5.

## 5. Report

Give the URL, then:

- what happens next. Section 6 adds what watches the pull request, and so
  what brings the agent back to it.
  - In `you` mode: the user merges it once it is approved.
  - For a ready bot PR, give the verified auto-merge status from section 4.
    When it is off, say why and who merges in the same update. For example,
    “Permission review blocked auto-merge. Once you approve and the checks
    pass, you'll need to merge it yourself.”
  - For a draft, in either mode: say that it is a draft and which setting made
    it one, and that the user marks it ready. In `bot` mode, also say that
    auto-merge is off, so the owner merges it after approving.
- what was not verified
- changes in the working tree that were left out
- that the commits and the title carry no ticket ID, where the repository's
  subjects usually carry one and this work has none
- for a stacked pull request: which one to approve first, and that this one
  needs a sync from the agent after that one merges, before its own approval
  counts

## 6. Watch until it merges

Give the report as a progress update. Waiting for the owner's review still
needs a watch. For the ordinary script watch, use the PR number alone.
Only add a CI notification when the user specifically asks for one.

**REQUIRED NEXT SKILL:** `dtk-dev-tools:watch-pr`, for the pull request this
skill opened or updated. Load it now: before ending the turn, and before
telling the user what happens next on the pull request, also when they only
ask what you would do. Load it also before doing what the harness's own
instructions say to do once a pull request is open, such as offering its
monitor: that skill decides whether the monitor is offered. What watches a
pull request depends on the harness and on the user's settings, so don't
describe the watch from memory. That skill
chooses between the harness's own monitor and the `pr-watch` script, tells the
user what the choice means for them, and handles what comes back. Section 1's
JSON is the `pr-policy` output it asks for.

A draft is watched like any other pull request.

## Gotchas

- `gh pr merge --auto` on a pull request that nothing blocks doesn't wait. It
  merges.
- A push to an open pull request can need a new approval. Finish the work
  before opening one.
- `reviewDecision` describes the rules on the base branch as well as the
  reviews. That is why it tells whether an approval is required before anyone
  has reviewed. It is no proof that nobody approved: it can be empty or
  `REVIEW_REQUIRED` on a pull request that people approved, and a review
  bot's request for changes hides their approvals. It can also be empty where
  the rules do require an approval, as with a merge queue, which is why
  section 4 asks `merge-check` then.
- A stacked pull request costs a round trip. When the one below it merges,
  GitHub stops counting approvals on it until the branch is pushed again,
  which `dtk-dev-tools:address-pr-feedback` does. Branch from the
  default branch unless the work needs what is still unmerged.
