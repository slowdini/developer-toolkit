---
name: clean-up-branches
description: Use when merged branches, local branches whose remote branch is gone, or leftover worktrees have piled up in a repository and should be deleted, or when asked which branches are safe to delete.
---

# Clean up branches

A merged pull request leaves its branch behind: on origin, in the clone, and
sometimes in a worktree. `branch-cleanup` works out which of them hold nothing
that isn't merged, and deletes exactly the ones it is told to.

Deleting a branch with unmerged commits loses work that nothing else points
to. So the script decides what can go, and the user decides what does.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Guardrails

- `branch-cleanup list` fetches from origin, drops remote-tracking branches
  that are gone there, and changes nothing else. Run it without asking.
- PAUSE before `branch-cleanup delete`, with the list. The answer covers the
  names in that question. A request to clean up asks for the list. It doesn't
  answer it.
- Delete only with `branch-cleanup delete`. What it keeps, stays: no
  `git branch -D`, `git push origin --delete`, `git worktree remove --force`
  or API call for a branch or worktree under `kept`.
- A kept branch the user wants gone anyway is theirs to delete. Say what it
  holds and give them the command.
- Never discard uncommitted changes to make a worktree removable.
- When the script says it couldn't read something, nothing was deleted. Run it
  again. A list it couldn't read is not an empty list.

## 1. List

Inside the clone (where `CLAUDE_PLUGIN_ROOT` isn't set in the shell, set it to this plugin's root folder, two folders above this `SKILL.md`, for every command in this skill):

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/branch-cleanup" list
```

It prints one JSON object:

| Field | Holds |
|---|---|
| `remote` | Branches on origin that can go, each with `name` and `why` |
| `local` | Branches in the clone that can go. `gone` says the branch it tracked is no longer on origin. `worktree` is the path of a worktree that has it checked out, or `null`. |
| `worktrees` | Worktrees that can go, each with `path`, `branch` and `why`. `ignored` lists the files there that git ignores, which go with the folder. |
| `kept` | Everything that stays, each with `where` (`remote`, `local` or `worktree`), `name` and `why` |

The default branch, `main`, `dev` and `hotfix/*` appear in none of them. They
are never deleted.

A branch can go for one of two reasons: a pull request from it merged and it
hasn't moved since, or the default branch has all of its commits.

## 2. Show the list and ask

Show what can go, grouped by where it is, with each `why`. For a worktree,
name what its `ignored` holds: a local `.env` or other untracked configuration
there exists nowhere else. Then show what stays and why. **PAUSE**: ask which
of the first group to delete.

What a `why` under `kept` calls for:

| `why` | What to say or offer |
|---|---|
| `pull request #N is open` | It is in review. Nothing to do. |
| `it has commits from after pull request #N merged` | The branch differs from what merged. Show what it has beyond the default branch with the command below. |
| `its commits are in no merged pull request` | Unmerged work. Or a merge the script couldn't see: it reads the 100 most recently updated closed pull requests. Show the commits the same way. |
| `it is checked out here` | Offer to switch to the default branch and list again. Switch only with a clean working tree. |
| `it has uncommitted changes`, `its worktree at PATH has uncommitted changes` | The changes are the user's to look at. Name the path. |
| `its state couldn't be read` | Git couldn't say whether the worktree is clean. Run `git -C PATH status` and report what it says. |
| `its branch NAME stays: …` | The worktree stays because its branch does. The branch's reason is the one to act on. |

```sh
git log --oneline "origin/$DEFAULT..$NAME"
```

Use `origin/$NAME` for a branch on origin.

## 3. Delete what the user picked

One command, with every name the user picked:

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/branch-cleanup" delete --remote NAME --local NAME --worktree PATH
```

- Repeat an option for each name.
- A local branch whose `worktree` isn't `null` needs that path as `--worktree`
  in the same command. If the user picked the branch and not the worktree, say
  that the two go together and ask.
- It checks every name against a fresh list first. If one isn't on it, the
  command says why and deletes nothing. Report that. The names that are still
  on the list can go in a second command, since the user already picked them.
- A branch on origin that moved after the list was made is refused. List
  again and show the user what changed.

## 4. Report

Say what was deleted, what stays and why, and anything the user has to look
at themselves.

When branches on origin keep piling up after merges, the repository doesn't
delete a branch when its pull request merges. That is the repository setting
"Automatically delete head branches". `solo-developer-toolkit:set-up-repo`
covers it, where it is installed.

## Gotchas

- A squash merge leaves no trace in git, so `git branch --merged` misses those
  branches and `git branch -d` refuses them. The script asks GitHub about the
  pull requests instead, which is why it needs `gh` to work.
- A pull request from a fork whose branch has the same name as one in this
  repository says nothing about this repository's branch. The script ignores
  it.
- Git counts a worktree that holds only ignored files as clean, and removes
  them with the folder without a word. That is why `ignored` is in the list.
