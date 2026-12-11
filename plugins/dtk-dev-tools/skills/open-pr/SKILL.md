---
name: open-pr
description: Use when opening a pull request on GitHub, or when work on a branch is ready for review — whether commits and `gh` go out as the user or as a GitHub App bot.
---

# Open a pull request and watch it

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

## Guardrails

- Never merge the pull request and never approve it. Not with the bot's
  credentials, and not with the user's.
- In `bot` mode everything goes out as the bot. When section 1 shows it
  wouldn't, stop. Don't retry as the user: no `env -u GH_TOKEN`, no other
  `gh`, no SSH remote. A pull request, merge or auto-merge control offered by
  the app you run in acts as the owner too. Don't use one.
- Turn auto-merge on only in `bot` mode, and only when the pull request says
  an approval is required (section 4). Where none is required,
  `gh pr merge --auto` merges at once.
- Never mark a draft pull request ready for review. That is the user's step.
- The base is the repository's default branch. Where that isn't `main`,
  `main` usually takes release pull requests only, which
  `dtk-maintainer-tools:create-release-pr` opens where it is installed. A
  workflow that uses the `release-guard` action enforces it.
- The body reports what was run. A check that wasn't run is "not run".
- Never push to the default branch or to `main`, and never force-push.

## Checklist

Copy these items into the task tracker before starting:

- [ ] Read who the pull request comes from, and confirm the bot in `bot` mode
- [ ] Look for a pull request the branch already has
- [ ] Run the project's checks, commit, and push the branch
- [ ] Open the pull request against the default branch, with auto-merge in `bot` mode if an approval is required
- [ ] Report the URL and what happens next
- [ ] Watch the pull request until it merges

## 1. Who the pull request comes from

Once per session (where `CLAUDE_PLUGIN_ROOT` isn't set in the shell, set it to this plugin's root folder, two folders above this `SKILL.md`, for every command in this skill):

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/pr-policy"
```

It prints JSON. Its `mode` decides the rest of this skill, and
`dtk-dev-tools:address-pr-feedback` reads the settings it carries.
Its `quiet_checks` and `quiet_logins` go to the watch in section 6.
If it fails, report its message and stop: the repository commits as a bot
that isn't set up on this machine, so part of the work would go out as the
user.

**`you` mode.** Run `gh auth status`. If no account is signed in, report it and
stop. Otherwise the pull request goes out as that account. Section 4 sets no
auto-merge.

**`bot` mode.** Run the command in `bot_check`:

| Line | Has to say |
|---|---|
| `Commits:` | a name that ends in `[bot]` |
| `Token:` | `ok, pushes go as NAME[bot]` |
| `gh:` | `through the shim, as NAME[bot]` |

- A `Remote:` or `Wiring:` line, a `gh:` line that says calls go out as you,
  or an error: part of the work would go out as the user. Report the line and
  stop. `dtk-bot:set-up-github-bot` has the fixes.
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
| One that nobody has reviewed: `reviewDecision` is `REVIEW_REQUIRED` or empty, and no line says `APPROVED` or `CHANGES_REQUESTED` | The push in section 3 updates it. Don't open a second. In `bot` mode, of section 4, do only the auto-merge step. |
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
- `git push -u origin HEAD`. If the push is refused, report the message. In
  `bot` mode, a refusal that says a GitHub App may not create or update a
  workflow means the App lacks the Workflows permission, which the user adds
  in the App's settings.

## 4. Open the pull request

The base:

```sh
gh repo view --json defaultBranchRef --jq .defaultBranchRef.name
```

Use another base only when the user names it. If they name `main` and the
default branch is a different one, PAUSE: say that `main` takes release pull
requests there, and ask whether they mean the default branch.

Read the whole range, since the pull request is all of it and not the last
commit:

```sh
git log --oneline "origin/$BASE..HEAD"
git diff --stat "origin/$BASE...HEAD"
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
  pull requests use.
- Under Verification, list only commands that ran in this session against the
  code that was pushed.
- `Closes #N` is for an issue the pull request resolves completely. Use
  `Refs #N` for one it only touches, and leave the line out when there is none.

```sh
gh pr create --base "$BASE" --title "TITLE" --body-file FILE
```

When `draft` in section 1's JSON is `true`, add `--draft`. Where the harness
you run in has its own setting for opening pull requests as drafts and you can
read it, that setting decides instead, on or off, and `draft` isn't used.
Where either one makes the pull request a draft, set no auto-merge below,
also on a pull request the branch already had, and never run `gh pr ready`.

**In `you` mode, stop here.** Don't set auto-merge: whether an approval merges
the pull request is the user's decision.

**In `bot` mode,** set auto-merge, which is what lets the owner's approval
merge it:

```sh
gh pr view NUMBER --json reviewDecision --jq .reviewDecision
```

| It prints | Then |
|---|---|
| `REVIEW_REQUIRED` | `gh pr merge --auto --merge NUMBER` |
| nothing | Don't run it. No rule on the base requires an approval, so the pull request would merge with no review. Say so. `dtk-maintainer-tools:set-up-repo` adds the rule. |

If `gh pr merge --auto` is refused, report the message and leave the pull
request open: the owner merges it by hand after approving. Don't change the
repository's settings. `dtk-maintainer-tools:set-up-repo` has them.

## 5. Report

Give the URL, then:

- what happens next. A comment, a review that comments or requests changes,
  a failing check or a conflict brings the agent back to it.
  - In `you` mode: the user merges it once it is approved.
  - In `bot` mode: approving merges it once the checks pass, or auto-merge is
    off, and why.
  - For a draft, in either mode: say that it is a draft and which setting made
    it one, and that the user marks it ready. In `bot` mode, also say that
    auto-merge is off, so the owner merges it after approving.
- what was not verified
- changes in the working tree that were left out
- for a stacked pull request: which one to approve first, and that this one
  needs a sync from the agent after that one merges, before its own approval
  counts

## 6. Watch until it merges

The report doesn't end the work. Before ending the turn, start the watch:

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/pr-watch" NUMBER
```

Give it one `--quiet-check "NAME"` for each entry of `quiet_checks` in
section 1's JSON, and one `--quiet-login "LOGIN"` for each entry of
`quiet_logins`. Quote each value: a check's name can hold spaces.

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/pr-watch" --quiet-check "Lighthouse report" --quiet-login "netlify[bot]" NUMBER
```

It prints one JSON object when something happens, which can take days. Run it
as a background command, where the harness has one that continues the session
when the command exits. Where it has none, run it with a `--timeout` the
harness allows, and say when that ends that nobody is watching.

| `event` | Then |
|---|---|
| `changes-requested`, `commented`, `checks-failed`, `conflict`, `behind` | **REQUIRED:** `dtk-dev-tools:address-pr-feedback`. Then watch again, with `--after` set to the `comments_through` this run printed, when it printed one. |
| `approved` | It has its approval and didn't merge. In `you` mode, it is the user's to merge: say so. In `bot` mode, say why it didn't merge, from `auto_merge`, `merge_state` and `checks`. Push nothing and merge nothing. |
| `merged`, `closed` | Report it. The flow is finished. |
| `timeout` | Report that it still waits. The user asks for the watch again. |

An entry of `checks.failed` or `comments` marked `"quiet": true` isn't work.
The user set that check aside, or listed that account as one whose comments
carry no feedback. Don't investigate, fix or rerun a quiet check, and name it
in the report as failed and set aside.

Don't watch again while something waits on the user, a PAUSE or an
escalation. Their answer comes first.

A draft is watched like any other pull request. When the watch ends with
`approved` on a draft, say that it merges only once the user marks it ready,
and don't mark it ready.

An event that comes back with the same `head_oid`, after a pass that changed
nothing, isn't worked on twice. Report it. When the user says to leave alone
one check that nothing requires (`required` is `false`), watch again with
`--quiet-check "NAME"`, not `--ignore checks-failed`, which would also hide a
required check's failure. When they say to leave one account's conversation
comments, use `--quiet-login "LOGIN"`. Say that
`git config --add agent-pr.quietCheck "NAME"` or
`git config --add agent-pr.quietLogin "LOGIN"` makes it lasting, and don't run
it: the user's config is theirs to change. When the user wants a whole event
left out, watch with `--ignore EVENT`.

## Gotchas

- `gh pr merge --auto` on a pull request that nothing blocks doesn't wait. It
  merges.
- A push to an open pull request can need a new approval. Finish the work
  before opening one.
- `reviewDecision` describes the rules on the base branch as well as the
  reviews. That is why it tells whether an approval is required before anyone
  has reviewed. It is no proof that nobody approved: it can be empty or
  `REVIEW_REQUIRED` on a pull request that people approved, and a review
  bot's request for changes hides their approvals.
- Each comment ends the watch as soon as it is posted. To leave several at
  once, a reviewer starts a review and submits them together.
- A stacked pull request costs a round trip. When the one below it merges,
  GitHub stops counting approvals on it until the branch is pushed again,
  which `dtk-dev-tools:address-pr-feedback` does. Branch from the
  default branch unless the work needs what is still unmerged.
