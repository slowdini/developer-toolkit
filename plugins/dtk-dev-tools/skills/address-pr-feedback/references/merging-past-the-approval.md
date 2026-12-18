# A pull request nobody can approve

Read this when `merge-check` in section 1 shows that the base's rules ask for
an approval and that nobody but the pull request's author has write access.

GitHub doesn't let a pull request's author approve it, so nobody can give that
approval. Such a pull request merges only when the user merges it past the
rules, and that skips the rules' required checks as well as the approval.

The agent never does that merge: not as the bot, not as the user, not through
a merge control of the app it runs in, and not with auto-merge. It finds out
what besides the approval is missing, and hands the user the command for
their own terminal.

NUMBER, AUTHOR and BASE are `merge-check`'s `number`, `author` and `base`.
HEAD_BRANCH is the `headRefName` that section 1 read.

## Step 1: carry the work over to the bot

Only in `bot` mode, where section 1's check passed, and only when the author
isn't the bot. In `you` mode, go to step 2.

PAUSE with:

> Pull request NUMBER was opened as AUTHOR, and nobody else with write access
> can approve it. I can carry it over to the bot: a new branch from BASE with
> its commits, pushed by the bot, as a new pull request you can approve. Then
> I close NUMBER with a link to the new one. Carry it over?

If yes, check the working tree as section 1's third case says, then:

```sh
git fetch origin
git switch -c "HEAD_BRANCH-bot" "origin/BASE"
git rev-list --reverse --no-merges "origin/BASE..origin/HEAD_BRANCH"
git cherry-pick COMMIT...
```

Pick the commits in the order `rev-list` prints them. If a pick stops on a
conflict, run `git cherry-pick --abort`, switch back to the branch you were
on, and run `git branch -D "HEAD_BRANCH-bot"`. Tell the user the commits don't
carry over cleanly, and go to step 2.

Then follow `dtk-dev-tools:open-pr` for the new branch. The new pull request
takes the old one's title, and its body starts with a line saying that it
carries over #NUMBER, which was opened as AUTHOR. Once it is open:

```sh
gh pr close NUMBER --comment "Carried over to #NEW, which the bot opened so that it can be approved."
```

Comments on the old pull request stay there. `open-pr` ends in the watch of
the new one, and this skill ends for the old one.

## Step 2: the usual work

If the user declines, there is no bot, or the commits didn't carry over, go
on with sections 2 to 6 on this pull request. A conflict, a branch behind its
base and a failing check are fixed as for any pull request. Don't push only
to make it look ready.

## Step 3: the report, at section 7

Run `merge-check NUMBER` again, the command as in section 1. Take the first
row that applies:

| `merge-check` shows | Report |
|---|---|
| `unknown` isn't empty | Each entry, and that no bypass can be suggested until it is settled. |
| Every `unmet` entry is a required check that "is still running" | That they run. Wait for them with `gh pr checks NUMBER --required --watch`, as a background command where the harness has one. Then run `merge-check` once more, and go by that answer without waiting again. |
| `unmet` isn't empty | Each entry, as what the pull request needs besides an approval. No bypass. |
| `other_approvers` is 1 or more | That someone else with write access can approve it now. |
| `approval.required` is 0 | That no approval is required any more, so the user can merge it as usual. |
| `bypass_command` is null | That everything but the approval is met, and that the user's account may not merge past the rules (`bypass` is BYPASS). A repository admin, or whoever the ruleset lets bypass it, can. |
| Otherwise | The alert below. |

The alert, with the values `merge-check` printed. SHA7 is the first 7
characters of `head_oid`, and BYPASS_COMMAND is `bypass_command`:

> Everything pull request NUMBER needs apart from an approval is met on commit
> SHA7, and nobody else can approve it. Only your bypass of the rules can
> merge it. The bypass also skips every check the rules require; they all
> pass on that commit now. In your own terminal:
>
> `BYPASS_COMMAND`
>
> It merges that commit and nothing pushed after it.

Never run that command, never merge another way, and don't turn on
auto-merge. The alert isn't a PAUSE: watch the pull request as section 8
says, and `merged` ends the flow.

If the user says the command stopped with "Head branch was modified", a
commit came in after `merge-check` ran, and nothing was merged. Run
`merge-check` again and report from that answer by this table: its command
pins the new commit. Never offer the command without `--match-head-commit`.
