---
name: clean-up-branches
description: Use when merged branches, local branches whose remote branch is gone, or leftover worktrees have piled up in a repository and should be deleted, or when asked which branches are safe to delete. Also when a pull request the session worked on or watched has just merged, or a release has just gone all the way through, and what it leaves behind can be offered for deletion.
---

# Clean up branches

`<plugin>` is the absolute directory two levels above this skill's directory.
Substitute it in paths below. Keep the target repository as your working directory.
Where skills have no namespace, use the name after `:` in `plugin:skill`.

A merged pull request leaves its branch behind: on origin, in the clone, and
sometimes in a worktree. `branch-cleanup` works out which of them hold nothing
that isn't merged, and deletes exactly the ones it is told to. It looks at every
branch, or at the branch of one pull request.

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
- After one pull request merged, look at that pull request's branch only
  (section 1). Other branches that could go aren't part of that work: don't
  list them, count them or mention them.
- Delete only with `branch-cleanup delete`. What it keeps, stays: no
  `git branch -D`, `git push origin --delete`, `git worktree remove --force`
  or API call for a branch or worktree under `kept`.
- A kept branch the user wants gone anyway is theirs to delete. Say what it
  holds and give them the command.
- Never discard uncommitted changes to make a worktree removable.
- Never remove the worktree the session runs in, also not by running a command
  from another folder.
- When the script says it couldn't read something, nothing was deleted. Run it
  again. A list it couldn't read is not an empty list.

## 1. Which branches, and when to offer

| What happened | What to look at |
|---|---|
| The user asks for a cleanup, or which branches can go. This can be at any time, and needs no merge or release first. | Every branch: `list` |
| A release went all the way through. `dtk-maintainer-tools:verify-release` makes this offer, where it is installed. | Offer a full cleanup in one line. On a yes, every branch: `list` |
| One pull request merged that the session opened, worked on or watched | That pull request's branch: `list --pr NUMBER` |
| Anything else, such as a pull request closed without merging, or old branches noticed during other work | Nothing. Don't offer. |

After a release, every pull request that went into it has merged, so what they
left behind can go in one pass. After a single merge, other work is still
under way, and its branches are for whoever is doing it.

## 2. List

Inside the clone, run the command for the chosen scope.

```sh
"<plugin>/scripts/branch-cleanup" list
"<plugin>/scripts/branch-cleanup" list --pr NUMBER
```

Either prints one JSON object. With `--pr`, it holds only what that pull
request left behind:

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

`--pr` stops with a message for a pull request that hasn't merged or whose
branch is in a fork. There is nothing to offer then.

## 3. Show the list and ask

Show what can go, grouped by where it is, with each `why`. For a worktree,
name what its `ignored` holds: a local `.env` or other untracked configuration
there exists nowhere else. Then show what stays and why. **PAUSE**: ask which
of the first group to delete.

For one pull request, that is one short question that names the branch and the
worktree, after the report of the merge. When nothing is left of it, or its
branch is one that is never deleted, say at most that, and ask nothing.

What a `why` under `kept` calls for:

| `why` | What to say or offer |
|---|---|
| `pull request #N is open` | It is in review. Nothing to do. |
| `it has commits from after pull request #N merged` | The branch differs from what merged. Show what it has beyond the default branch with the command below. |
| `its commits are in no merged pull request` | Unmerged work. Or a merge the script couldn't see: it reads the 100 most recently updated closed pull requests. Show the commits the same way. |
| `it is checked out here` | Nothing else keeps it. Ask one question for both steps: switch to the default branch, and delete this one. On a yes, `git switch DEFAULT`, `git pull --ff-only`, then section 4. With uncommitted changes, or when the switch fails, delete nothing and say why. |
| `it is checked out in the worktree you are in, PATH` | Nothing else keeps it, and the session needs the folder. See below. |
| `it is checked out at PATH` | The clone's own folder has it checked out. It can go once the user switches that folder to another branch. |
| `it has uncommitted changes`, `its worktree at PATH has uncommitted changes` | The changes are the user's to look at. Name the path. |
| `its state couldn't be read` | Git couldn't say whether the worktree is clean. Run `git -C PATH status` and report what it says. |
| `its branch NAME stays: …` | The worktree stays because its branch does. The branch's reason is the one to act on. |

```sh
git log --oneline "origin/DEFAULT..NAME"
```

Substitute the default branch and branch name. Use `origin/NAME` on origin.

### The worktree the session runs in

Removing it would leave the session without a folder to run in. Where the
harness can take the session out of a worktree and keep the worktree, offer
that. After it, list again: the worktree is then one that can go.

Otherwise it goes once the session is over. Name what git ignores there, which
goes with the folder (`git status --short --ignored` shows it), and give the
user the command, with the real paths and name in it. `CLONE` is the first
path that `git worktree list` prints:

```sh
git -C CLONE worktree remove PATH && git -C CLONE branch -D NAME
```

## 4. Delete what the user picked

One command, with every name the user picked:

```sh
"<plugin>/scripts/branch-cleanup" delete --remote NAME --local NAME --worktree PATH
```

- Repeat an option for each name.
- After `list --pr NUMBER`, give `delete` the same `--pr NUMBER`. It then
  refuses any other branch.
- A local branch whose `worktree` isn't `null` needs that path as `--worktree`
  in the same command. If the user picked the branch and not the worktree, say
  that the two go together and ask.
- It checks every name against a fresh list first. If one isn't on it, the
  command says why and deletes nothing. Report that. The names that are still
  on the list can go in a second command, since the user already picked them.
- A branch on origin that moved after the list was made is refused. List
  again and show the user what changed.

## 5. Report

Say what was deleted, what stays and why, and anything the user has to look
at themselves.

When branches on origin keep piling up after merges, the repository doesn't
delete a branch when its pull request merges. That is the repository setting
"Automatically delete head branches". `dtk-maintainer-tools:set-up-repo`
covers it, where it is installed.

## Gotchas

- A squash merge leaves no trace in git, so `git branch --merged` misses those
  branches and `git branch -d` refuses them. The script asks GitHub about the
  pull requests instead, which is why it needs `gh` to work.
- A pull request from a fork whose branch has the same name as one in this
  repository says nothing about this repository's branch. The script ignores
  it.
- A branch that was just made has no commits of its own, so the default branch
  has all of them and the full list holds it. Someone may be about to work
  there: say so for a branch or worktree that looks new.
- Git counts a worktree that holds only ignored files as clean, and removes
  them with the folder without a word. That is why `ignored` is in the list.
