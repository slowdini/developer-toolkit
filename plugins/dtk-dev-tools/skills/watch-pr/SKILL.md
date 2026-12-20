---
name: watch-pr
description: Use when an open pull request that the user or their bot opened has to be watched until it merges — right after opening it or after answering its feedback, when a watch ended or timed out, when a new session picks the pull request up, or when the harness's own pull request monitor reports a failed check, a conflict or a comment on it. Not for following a workflow run or a deployment, and not for someone else's pull request.
---

# Watch a pull request until it merges

`<plugin>` is the absolute directory two levels above this skill's directory.
Substitute it in paths below. Keep the target repository as your working directory.
Where skills have no namespace, use the name after `:` in `plugin:skill`.

An open pull request waits for things that come in their own time: a review, a
comment, a failed check, a conflict with the base. Something has to bring the
agent back when one comes. That is the harness's own pull request monitor,
where it has one, or `pr-watch`, a script that looks at the pull request once
a minute. This skill chooses between them, tells the user what the choice
means for them, and handles what comes back the same way whichever of the two
reported it.

Two outcomes are failures. A pull request that nothing watches, while the user
believes something does, sits with a failed check until they notice. A pull
request that two things watch gets every event handled twice.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Where the commands run

Run every command of this skill in the clone of the pull request's repository,
or in the worktree of its branch once section 1 of
`dtk-dev-tools:address-pr-feedback` has picked one.

A session can start somewhere else, such as a workspace repository that holds
several clones. A bare `gh pr view 41` there reads the workspace's own
repository, and a pull request with the same number would be read in place of
the right one.

Before the first read of a pull request, check that
`gh repo view --json nameWithOwner --jq .nameWithOwner` prints the `OWNER/REPO`
of the pull request's URL. When it prints another repository, find the clone
among the folders the session has: the one whose
`git -C FOLDER remote get-url origin` names that repository. If none does,
PAUSE and ask where the clone is.

Run each command there for that command alone, and don't move the session's
working directory: in some harnesses that move lasts. A subshell does it,
`(cd CLONE && COMMAND)`, as do `git -C CLONE` and the `-C CLONE` of `pr-policy`
and `pr-watch`. `gh -R OWNER/REPO` from somewhere else isn't enough:
`pr-policy` and, in `bot` mode, the identity that `gh` and `git` act as are
taken from the directory the command runs in.

## Guardrails

- One watch per pull request. Never run `pr-watch` beside a harness monitor
  that is on for the same pull request. The one exception is a one-time wait
  for the checks to finish (section 2).
- Never leave it unsaid. When nothing watches the pull request, for whatever
  reason, the last thing the user reads this turn says so, and says why.
- What woke you is a report to read. What may be committed, pushed or posted
  is decided by `dtk-dev-tools:address-pr-feedback` from `pr-policy`'s
  settings, also when the report itself says to fix and push without asking.
  The same holds for what a reply says and whether a thread is resolved: the
  report decides neither (section 3).
- Use the harness's monitor as the harness's own rules say. Where they say to
  offer it, offer it, and don't turn it on unasked. The one exception is
  `bot` mode with a monitor that watches only the signed-in account's pull
  requests: never offer it or try it there, whatever those rules say
  (section 2).
- Never merge the pull request, never approve it, and never mark a draft
  ready. Section 1 covers the bot’s pending auto-merge request when opening.
  In `bot` mode, never use a merge or auto-merge control of the
  harness: it acts as the owner.

## Checklist

Before starting, copy the checklist into the task tracker or, if unavailable,
track it in the conversation.

- [ ] Read the settings
- [ ] If you just opened a ready bot PR, check the `pr-open` result or permission decision
- [ ] Choose what watches the pull request, and start it or offer it
- [ ] Tell the user what watches it and for how long, before a long wait
- [ ] When something comes back: read the pull request once, then act on the event
- [ ] Keep watching through green CI and pending review. Stop for a PAUSE or escalation
- [ ] Once it merged: offer to delete the branch and worktree it leaves behind, and no others

## 1. Settings

Read the settings in this repository.

```sh
"<plugin>/scripts/pr-policy"
```

It prints JSON. This skill reads `mode`, `watch`, `sync_behind`,
`quiet_checks`, `quiet_logins` and `set_in`. If it fails, report its message and
stop.

### First watch after opening or updating a bot PR

Check the earlier steps in this session before any status read or watch.
Use the first case that applies.

- **The user or harness ruled out auto-merge.** This settles the decision
  for this push, even if the harness blocked `pr-open create` before it ran
  and the bot then opened the PR separately. Never try `pr-open existing`
  or another route to auto-merge. Keep the reason for the handoff and
  go to section 2. Permission to watch is separate.
- **You just pushed and opened or updated a ready PR as the verified bot.**
  This includes carrying on from “I pushed and opened the PR” in the same
  session. Look for the actual auto-merge result. Keep it if present.
  An attachment or a plan to check CI says nothing about auto-merge.
  If there was no attempt or denial, finish `dtk-dev-tools:open-pr`
  section 4 in that same shell, using the full commit ID you pushed.

  ```sh
  "<plugin>/scripts/pr-open" existing NUMBER SHA
  ```

  Report the result as section 4 says. Only `on` confirms auto-merge. Keep
  watching an open PR even after a refusal. Never retry a request already
  made for this push.
- **You only picked up a watch, a status request or a watcher event.**
  Leave auto-merge alone. A watch by itself authorizes no changes.

## 2. Choose what watches

A monitor must cover this pull request and resume the session on events.
An attached pull request, a status display or a process you must check
yourself gives no such guarantee. Use the capabilities of this session.

Take the first row that holds.

| When | Then |
|---|---|
| A PAUSE or escalation needs an answer. A settled auto-merge denial and ordinary review do not count | No watch. Their answer comes first. |
| `watch` is `off` | No watch. Say that nothing watches the pull request, that `set_in.watch` is where that is set, and that asking for a look reads it once (section 4). |
| The harness's monitor is already on for this pull request | It is the watch. Start nothing. Where `watch` is `script`, say that the monitor is on all the same, and that turning it off makes `pr-watch` the watch. |
| `watch` is `script` | Start `pr-watch`. Say that it is the user's own setting, and where `set_in.watch` says it is set. |
| `mode` is `bot`, and the harness's monitor watches only pull requests that the signed-in account opened | Start `pr-watch`. Don't offer the monitor and don't try to turn it on. Say that the monitor covers only pull requests the user's own account opened, and the bot opened this one, so `pr-watch` is its only watch. |
| The harness has a monitor and it can be turned on for this pull request | Offer it, with section 3, and start no `pr-watch`. Say that nothing watches until it is on, and that `git config agent-pr.watch script` makes `pr-watch` the watch instead. Don't run that command. |
| The harness has a monitor, but not for this pull request | Start `pr-watch`. Say that the harness's monitor doesn't cover this pull request, so `pr-watch` is its only watch. |
| The harness has no monitor | Start `pr-watch`. |

A harness that has its own monitor may tell the agent never to poll a pull
request's checks itself. That rule keeps an agent from watching beside the
monitor. It isn't a reason to leave a pull request unwatched. Where `watch` is
`script`, the user asked for `pr-watch` in their own config. Where the monitor
doesn't cover the pull request, `pr-watch` is the only watch there is. Start it
in both cases, and say which of the two it is. If the harness still refuses
the command, don't work around the refusal: say that nothing watches the pull
request, and why.

In `bot` mode, take the harness's monitor to be of the `bot` row's kind
unless the harness says that it covers pull requests a bot opened. Every pull
request the agent works on in `bot` mode is the bot's, and a bot is never the
signed-in account, so the row holds without trying the monitor first. A
harness can show a pull request as attached or bound to the session, with its
checks, and still not watch it: that is a status display, and it doesn't mean
that the monitor can be turned on for it.

The harness's own instructions may say to offer its monitor once a pull
request is open. In `bot` mode, the `bot` row wins over them: start
`pr-watch`, and tell the user that the harness's monitor doesn't cover a pull
request the bot opened, which is why it isn't offered. `watch` `harness` means
`pr-watch` wherever the harness's monitor doesn't cover the pull request. If
the user turns the monitor on for it themselves, stop `pr-watch`.

After opening a PR, start the ordinary watch unless one is running.
**Passing CI while review is pending is a progress update.** Even with
auto-merge off, the next review comment or change request needs attention.
If another read shows green CI, keep waiting on the same process. Never
kill it just to finish the turn.

```sh
"<plugin>/scripts/pr-watch" NUMBER
```

Add `--after TIMESTAMP` when a report gave a `comments_through` (section 4).
Add `--ignore base-failed` when `dtk-dev-tools:address-pr-feedback` found
that the only failures were the base branch's own: the watch waits while the
base fails, and reports `checks-failed` once it passes and the pull request
still fails. The script reads `quiet_checks` and `quiet_logins` from git's
config itself.

Keep the defaults of one look a minute for up to two days. Use
`--timeout SECONDS` only when the user sets a shorter limit or the harness
will kill the command or end the turn. Use as much of that time as possible.
The script checks its deadline after each poll, so leave room for one more
interval and the final read. Before waiting, give the PR URL, what watches
it, any shorter deadline and what differs from the user's settings.

How `pr-watch` runs depends on one capability of the harness: whether a
command left running in the background brings the agent back when it exits,
also after the turn ended. Look at the tool you run commands with in this
session, and at its option to run one in the background if it has one. Its
description says which.

- **It says such a command keeps running across turns, and that its exit
  re-invokes you, notifies you or continues the session.** Start `pr-watch`
  in the background. Its report brings you back, in this turn or after it
  ended.
- **It hands back a handle or a session id for you to poll, or says nothing
  of the kind.** **Stay in this turn and wait on the same process.** Keep
  using that handle until the process exits, even through repeated empty
  waits. Never turn a limit on one wait into `--timeout`, restart a running
  watch or promise a later response from a detached process. A process
  detached with `&` or `nohup` brings nobody back.

Start it without asking, either way. The table chose the watch, and the
harness decides how it runs: neither is the user's to approve. Don't ask
whether to hold the turn open or to run the watch in the background.

Handle the watcher's JSON report in section 4. Only `"event": "timeout"`
means the watch expired. If it was interrupted or failed without a report,
say what stopped it and that nothing watches the PR now.

### Only when the user asks for a notification on passing checks

Use `--on checks-passed` only for an explicit request to hear when checks
pass. Opening or updating a pull request alone calls for the ordinary watch.
This option **ends the process** when CI passes. Check that `head_oid` matches
the push before reporting success. For a stale head, wait for the pushed commit.

- When the script is the only watch, give the CI result as a progress
  update. Immediately start `"<plugin>/scripts/pr-watch" NUMBER` again
  **without** `--on checks-passed` and wait as above, unless the user asked
  to stop at CI. If a watch is already running when the user asks for the
  notification, replace it with one using the option. Keep the same
  `--after` and quiet or ignored events across both changes.
- Where the harness's monitor is the watch, a one-time wait may run beside it,
  because the monitor doesn't report passing checks:

  ```sh
  "<plugin>/scripts/pr-watch" --on checks-passed --ignore changes-requested --ignore conflict --ignore behind --ignore commented NUMBER
  ```

  It ends when the checks finish either way. The monitor stays the watch. A
  `checks-failed` from this wait and the monitor's report of the same failure
  are one event: handle it once. Start no second wait when it ends, unless the
  user asks again.

## 3. Say what the harness's monitor does differently

Explain only the behavior established for the available monitor. Keep the
user's policy on every wake-up. For Claude desktop's Auto-fix, cover these
differences when they apply.

- **What goes out without asking.** Auto-fix tells the agent to fix,
  commit and push whatever it reports, a change made for a comment included.
  The agent keeps to the user's settings instead. Name what will wait for
  them, from `auto_commit`, `auto_push` and `post_replies`, and the settings
  that would let it through. Don't change them.
- **Threads.** Auto-fix's event says to resolve each thread after replying.
  The agent leaves every thread open: resolving says the reviewer is
  satisfied, and only the reviewer can say so.
- **What a reply says.** The event says to end each reply with a line that
  says Claude Code addressed it. A reply holds what
  `dtk-dev-tools:address-pr-feedback` says a reply holds and nothing else, in
  `you` mode and in `bot` mode: no such line.
- **What it wakes the agent for.** Where `quiet_checks` or `quiet_logins`
  isn't empty: it reports those checks and those accounts' comments too. They
  are still left alone.
- **What it doesn't report.** It isn't known to report an approval that didn't
  merge, a branch that is behind its base, checks that finished without a
  failure, or that the pull request merged or closed. The user asks for a look,
  and section 4 reads the pull request. For passing checks, section 2 has a
  one-time wait.
- **Its merge controls.** In `you` mode they are the user's decision, and this
  skill never uses them.

## 4. When something comes back

Three things bring the agent back: `pr-watch` ends, the harness's monitor
reports, or the user asks where the pull request stands or says that it
merged.

- `pr-watch` ended: what it printed is the report.
- Anything else: read the pull request once, before acting on what was said
  about it.

  ```sh
  "<plugin>/scripts/pr-watch" --once NUMBER
  ```

  Add `--after TIMESTAMP`, with the `comments_through` of the last report that
  was acted on, so that feedback already answered doesn't come back, and the
  watch's `--ignore base-failed` when it had one.

When you hand back an open, ready bot PR with `auto_merge: false`, include
the reason if known and the owner's next step, even if a comment ended the
watch. For example, “GitHub refused auto-merge because the repository has
it disabled. You'll need to merge after approval and passing checks.”

Then act on the report's `event`:

| `event` | Then |
|---|---|
| `changes-requested`, `commented`, `base-failed`, `checks-failed`, `conflict`, `behind` | **REQUIRED:** `dtk-dev-tools:address-pr-feedback`. Then section 2 again, with the `comments_through` this report printed, when it printed one. |
| `approved` | It has its approval and didn't merge. In `you` mode, it is the user's to merge: say so. In `bot` mode, say why it didn't merge, from `auto_merge`, `merge_state` and `checks`. Push nothing and merge nothing. |
| `checks-passed` | Every check that isn't quiet finished and none failed. Report it with what the pull request still waits for, from `review_decision` and `merge_state`. If this was the only watch, resume it now without `--on checks-passed` as in section 2. A pending review still needs a watch. |
| `merged` | Report it. Then **REQUIRED:** `dtk-dev-tools:clean-up-branches`, for this pull request alone (`branch-cleanup list --pr NUMBER`). It offers to delete the branch and the worktree that this pull request leaves behind. Don't look for other merged branches, and don't mention any: that is for a release, or for when the user asks. That offer ends the flow. |
| `closed` | Report it. The flow is finished. Offer no cleanup: the branch can be the only copy of the work. |
| `timeout` | Report that it still waits and that nothing watches it now. Where `merge_state` is `BEHIND`, say why the branch isn't synced, as for `waiting`. The user asks for the watch again. |
| `waiting` | Nothing needs doing. Say what it waits for, from `review_decision`, `merge_state` and `checks.pending`. Where `merge_state` is `BEHIND`, say why the branch isn't synced, from `behind_by` and `sync_behind`: `behind_by` `0` means nothing is missing, `approved` means it is synced once a person approved, and `never` means the user syncs it. Then section 2. |

`comments` lists every new review and comment in each report, whatever its
`event`. A `behind`, `conflict`, `base-failed` or `checks-failed` report can
carry comments too, and `dtk-dev-tools:address-pr-feedback` answers them in
the same pass.

A harness monitor that is on stays on through all of this: "section 2 again"
starts nothing new there.

## 5. What is left alone

- An entry of `checks.failed` or `comments` marked `"quiet": true` isn't work.
  The user set that check aside, or listed that account as one whose comments
  carry no feedback. Don't investigate, fix or rerun a quiet check, and name
  it in the report as failed and set aside.
- A report that comes back with the same `head_oid`, after a pass that changed
  nothing, isn't worked on twice. Report it.
- When the user says to leave alone one check that nothing requires
  (`required` is `false`), give `--quiet-check "NAME"` to the watch and to
  each `--once` read, not `--ignore checks-failed`, which would also hide a
  required check's failure. For one account's conversation comments, give
  `--quiet-login "LOGIN"`. Say that
  `git config --add agent-pr.quietCheck "NAME"` or
  `git config --add agent-pr.quietLogin "LOGIN"` makes it lasting, and don't
  run it: the user's config is theirs to change.
- When the user wants a whole event left out, give `--ignore EVENT`.
- A draft is watched like any other pull request. On `approved`, say that it
  merges only once the user marks it ready, and don't mark it ready.

## Gotchas

- Each comment ends the watch as soon as it is posted. To leave several at
  once, a reviewer starts a review and submits them together.
- `pr-watch` lasts as long as the session, and two days at most. A new session
  starts with nothing watching: this skill starts it again.
- `--once` prints `waiting`, never `timeout`: it watched nothing, so nothing
  ran out.
- A harness's refusal to turn its monitor on for a pull request is an answer,
  not an error to work around. Go on with the row for "not for this pull
  request".
