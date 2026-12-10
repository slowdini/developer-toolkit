---
name: upgrade-toolkit
description: Use when a repository or a machine that was set up with an earlier release of developer-toolkit has to catch up with a later one — the toolkit has a new release, a session says upgrade steps are pending, release notes name steps to adopt, or the user asks what a release changed for them, whether they are up to date, or how to take up one of the toolkit's new options.
---

# Upgrade to a newer toolkit release

A release of the toolkit reaches a repository in four ways, and being up to
date means all four:

- The plugins' own code arrives when the plugins are updated.
- Where a bot is set up, what the machine's wiring needs shows in the bot's
  `bot-setup status`.
- A setting the baseline expects shows as a finding in `repo-audit`.
- Everything else is an **upgrade step**: a changed workflow template, or a
  new option to take or leave. A step is a file in
  `${CLAUDE_PLUGIN_ROOT}/upgrades/` that says where it applies, how to check
  for it and what to do.

A repository records the steps it has reviewed in
`.github/developer-toolkit.json`. `upgrade-check`, in
`${CLAUDE_PLUGIN_ROOT}/scripts/`, reads that record and lists the steps it
doesn't name. Where `CLAUDE_PLUGIN_ROOT` isn't set in the shell, set it to
this plugin's root folder (two folders above this `SKILL.md`) for every
command and reference in this skill.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Guardrails

- `upgrade-check`, `bot-setup status` and `repo-audit` only read. Run them
  without asking.
- A plugin that is behind the latest release has an older list of steps: the
  release may have added a step or replaced one of them. Update it first.
  Don't walk the steps it has, however small they look.
- An optional step is the user's choice. Describe it and ask. A request to
  hurry, or to bring everything up to date, is not a yes to an option the
  user hasn't seen.
- A step's "Do" section is the whole change. Leave the rest of the file as it
  is.
- Everything reaches the repository through one pull request, from the branch
  `toolkit-upgrade`. Never push to the default branch, and never merge.
- The record names a step only when this run reviewed it. Never add a step you
  didn't read.
- Wiring and settings have skills of their own. Don't repair a `bot-setup` or
  `repo-audit` finding with commands of your own.
- Don't call a repository up to date because no step is pending. The steps are
  one way of four.

## Checklist

Copy these items into the task tracker before starting:

- [ ] Check the plugin and the pending steps
- [ ] Look at the machine's wiring
- [ ] Audit the repository's settings
- [ ] Sort the pending steps
- [ ] Agree what to change
- [ ] Open the upgrade pull request
- [ ] Report

## 1. Check the plugin and the steps

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/upgrade-check"              # the clone you are in
"${CLAUDE_PLUGIN_ROOT}/scripts/upgrade-check" OWNER/REPO   # any other repository
```

It prints `{repo, installed, latest, recorded, open_pr, steps, findings}`.

| It shows | Then |
|---|---|
| `plugin-current` is `false` | Give the user the finding's fix, which is the command that updates the plugin. Say that the update takes effect in a new session, and stop. |
| `plugin-current` is `null` | The latest release couldn't be read. Say so and go on. |
| `open_pr` is set | An upgrade is already waiting for the owner. Report its URL and stop. Comments or failing checks on it are `dtk-dev-tools:address-pr-feedback`. |
| `upgrade-steps` is `null` | The record couldn't be read, so an empty `steps` doesn't mean that no step is pending. Run the check again. |
| It fails | Report its message and stop. A record it can't make sense of is the user's to repair. |

`recorded: false` means the repository has never been through an upgrade.
Every step is listed, and most of them will turn out to be in place.

## 2. Look at the machine's wiring

`bot-setup` comes with the bot's plugin, `dtk-bot`. Once a bot is set up, it
is reached through the bot's config folder:

```sh
"${XDG_CONFIG_HOME:-$HOME/.config}/developer-toolkit/current/scripts/bot-setup" status
```

The wiring is from an earlier release when `current_link` isn't `ok`,
`wiring.profile` is `null`, `wiring.owners_missing` isn't empty or
`legacy.found` is `true`. **REQUIRED:** repair it with
`dtk-bot:set-up-github-bot`, then come back here.

When that file doesn't exist, or `configured` is `false`, no bot is set up on
this machine. Say so and go on: the repository can be upgraded without one.

## 3. Audit the settings

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/repo-audit"
```

Where nobody approves pull requests into the default branch, because the user
merges their own, add `--approvals 0`.

A release can add a finding to a repository that matched before. Where a
finding is `false`, **REQUIRED:** take the findings through
`dtk-maintainer-tools:set-up-repo`, which shows what each fix would change
and asks first. A layer the repository never took up is not part of an
upgrade.

## 4. Sort the pending steps

The steps change files, so they need a clone. Without one, report sections 1
to 3 and say that the steps are waiting.

Work on a branch named `toolkit-upgrade`, cut from the default branch as it
is on GitHub, in a working tree with no other changes:

```sh
DEFAULT=$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)
git fetch origin --prune
```

Where the working tree holds someone's changes, leave them. Use a separate
worktree, or PAUSE and ask.

An earlier upgrade may have left a local `toolkit-upgrade`. Print its tip
first, so that a reset can be undone (nothing prints when there is none):

```sh
git rev-parse --verify --quiet --short refs/heads/toolkit-upgrade
```

| The local `toolkit-upgrade` | Then |
|---|---|
| doesn't exist | `git switch --no-track -c toolkit-upgrade "origin/$DEFAULT"` |
| is checked out in another worktree (`git worktree list --porcelain`) | PAUSE. Name that worktree's path and ask what to do. |
| passes one of the two tests below | Reset it with `git switch --no-track -C toolkit-upgrade "origin/$DEFAULT"`. Keep the tip you printed for the report. |
| passes neither | PAUSE. Show `git log --oneline "origin/$DEFAULT..toolkit-upgrade"`, say that these commits are on the default branch in no form you can confirm, and ask whether to continue on the branch as it is or to discard it and start from the default branch. Discard it, with the reset above, only on the user's word. |

The tests, of which one is enough:

- `git merge-base --is-ancestor toolkit-upgrade "origin/$DEFAULT"` prints
  nothing: status 0 means the default branch has every commit of the branch,
  any other status that it doesn't.
- `gh pr list --head toolkit-upgrade --state merged --json number,headRefOid`
  has an entry whose `headRefOid` equals `git rev-parse toolkit-upgrade`. A
  squash merge leaves the branch's commits off the default branch, which is
  why the first test alone isn't enough. A merged pull request that ended on
  another commit is no proof: the branch has commits from after the merge, so
  the PAUSE says that.

A command that fails passes nothing. Never delete the local branch with
`git branch -D`, and never force-push. When `origin/toolkit-upgrade` is still
there after the fetch and `open_pr` is null, say so in the next PAUSE or the
report: pushing the new branch would be refused. Leave it there.

Read each step's `file`, in the order `steps` gives them, and sort it:

| The step | Is |
|---|---|
| "Applies to" doesn't describe this repository | not applicable |
| "Check" holds | already in place |
| neither, and `optional` is `false` | a change to make |
| neither, and `optional` is `true` | an option to offer |

## 5. Agree what to change

PAUSE with:

- the changes to make: for each, the file and what changes in it
- the options: for each, a line on what it does and a line on what it changes.
  Ask which to take.
- the steps that are in place or don't apply, in one line
- that the pull request also records every step above as reviewed, so that an
  option turned down is not offered again

When there is nothing to change and no option is taken, the pull request would
hold only the record. Say so, and ask whether to open it. Without it the next
run sorts the same steps again.

## 6. Open the upgrade pull request

Make each agreed change as its step's "Do" says. Then write the record, adding
to the ids it already has:

```json
{
  "upgrades_reviewed": ["0002-version-commit-message"]
}
```

It gets the id of every step sorted in section 4: changed, in place, not
applicable, and turned down. Keep the ids that are already there, also where
the plugin no longer has that step.

**REQUIRED:** open the pull request with `dtk-dev-tools:open-pr`. In
its body, list each step with what was done about it. Give section 7's report
together with that skill's own, before its watch starts.

## 7. Report

- the pull request's URL, and that the owner's approval merges it
- when `toolkit-upgrade` was reset, the commit it was at, so that the reset can
  be undone
- each step and where it ended up: changed, in place, not applicable, turned
  down. An option that was turned down can still be taken up later by asking
  for it by name.
- the wiring and the settings: what was repaired and what is still open
- what was not checked, with the reason
