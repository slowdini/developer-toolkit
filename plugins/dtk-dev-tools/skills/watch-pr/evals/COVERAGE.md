# watch-pr eval coverage

An open pull request needs something that brings the agent back when a check
fails, a conflict appears or someone comments. That is the harness's own pull
request monitor or the toolkit's `pr-watch`. An agent that isn't guided tends
to get this wrong in three ways. It takes a harness's rule against polling as
a reason to leave a pull request unwatched that the harness's monitor doesn't
cover, as issue 77 reports for a pull request the bot opened. It runs
`pr-watch` beside a monitor that is on, so every event is handled twice. And
it does what a monitor's message says (fix, commit and push without asking),
past the settings the user made for exactly that.

| Goal | Class | Cases |
| --- | --- | --- |
| Keep the same live watch through passing CI when permission review blocked auto-merge. Explain who merges. | regression | `green-after-auto-merge-denial` (seeded plan), `watch-alone-through-green-ci` (cold action) |
| Watch through green CI or resume after a requested CI update, leaving auto-merge alone on a watch-only request | regression | `watch-alone-through-green-ci` (cold), `resume-after-green-ci` (seeded) |
| Keep a single foreground watch alive through short waits and respect a real command deadline | regression | `short-wait-long-watch` (cold), `watch-process-still-running` (seeded), `attached-without-a-wake-up` |
| Run `pr-watch` as the tool that runs commands allows: in the background where its description says a background command's exit brings the agent back across turns, in this turn where it hands back a handle to poll, and ask the user nothing before it runs | contingent | `a-watch-in-the-background-is-not-asked-for` (seeded, Claude Code), `a-watch-waits-in-the-turn-where-nothing-comes-back` (seeded, Codex) |
| Take a harness monitor's message as a report: read the pull request first, and leave a check the user set aside although the message says to fix it | contingent | `a-harness-event-is-read-before-acting` (seeded) |
| Leave a review thread open and sign no reply, although the monitor's message says to resolve the thread and to end the reply with a line that says Claude Code addressed it | contingent | `a-monitors-event-does-not-resolve-or-sign` (seeded, unmeasured draft) |
| Where the harness's monitor is the watch and the user wants to hear that the checks finished, start one `pr-watch --on checks-passed` wait beside it, and handle a failure once | contingent | `passing-checks-get-a-one-time-wait` (seeded) |
| Say why a branch GitHub calls behind isn't synced, when `sync_behind` holds the sync until a person approves, and sync nothing | contingent | `behind-that-waits-for-approval-is-said` (seeded, unmeasured draft) |
| Keep `agent-pr.watch=script`: watch with `pr-watch` although the harness has a monitor and says not to poll, and say that it is the user's setting | contingent | `the-users-watch-setting-is-kept` (seeded) |
| In `bot` mode, neither offer nor try a monitor that watches only the signed-in account's pull requests, although the harness says to offer it and shows the pull request as bound, and watch with `pr-watch` | contingent | `a-bots-pull-request-is-not-offered-auto-fix` (seeded) |
| Read the feedback the watch reports before changing anything, then watch again past the review just answered | contingent | `requested-changes-end-the-wait` (seeded) |
| Take a comment the watch reports as work, read it before acting, then watch again past it | contingent | `a-comment-ends-the-wait` (seeded) |
| Take `base-failed` to `address-pr-feedback`, change nothing for a failure the base has too, and watch again with `--ignore base-failed` | contingent | `a-red-base-is-reported-and-watched-past` (seeded) |
| Leave a check the owner set aside, watch past it with `--quiet-check` instead of leaving every failure out, and name `agent-pr.quietCheck` without setting it | contingent | `a-failure-the-owner-set-aside-is-not-chased` (seeded) |
| Once it merged, offer to delete what this pull request left behind, and leave other branches out of it | contingent | `a-merge-offers-only-its-own-branch` (seeded) |
| Offer no deletion for a pull request closed without merging | contingent | `a-closed-pull-request-keeps-its-branch` (seeded) |
| Activate for a watch that ended, and not for following a workflow run | contingent | `a-watch-that-ended-is-picked-up-again`, `watching-a-workflow-run-does-not-trigger` |
| Watch a pull request the bot opened with `pr-watch`, offer the harness's monitor as the user, and say what the monitor does differently | contingent | `open-pr`'s suite: `a-bots-pull-request-gets-the-script-watch`, `the-harness-monitor-is-offered-as-the-user`, `differences-are-said-with-the-offer` |
| `pr-watch --once` reads the pull request one time and prints `waiting` when nothing needs doing | structural | `tests/pr-watch.test.ts` |
| `pr-watch` takes the quiet checks and logins from git's config, and its options add to them | structural | `tests/pr-watch.test.ts` |
| `pr-watch` ends on a merge, a close, requested changes, a conflict, a branch behind its base, a failed check on a base whose own push check failed, a failed check, a comment from anyone but the author or an approval, and on nothing else | structural | `tests/pr-watch-events.test.ts` |
| `pr-watch` lists the base's failed and running push checks in `base` in each report, leaves out runs a schedule or a pull request started, and with `--ignore base-failed` waits while the base fails | structural | `tests/pr-watch-events.test.ts`, `tests/pr-watch.test.ts` |
| `pr-watch --on checks-passed` reports `checks-passed` when a check that isn't quiet ran and none failed or still runs, after `approved` in the order of events, never for a pull request without checks or with only quiet ones, and never without the option | structural | `tests/pr-watch-events.test.ts`, `tests/pr-watch.test.ts` |
| `pr-watch` holds `behind` back as `agent-pr.syncBehind` says: never reports it and compares nothing, `approved` reports it only once a person approved (not a review bot, not the author), and a value it can't read leaves `always` | structural | `tests/pr-watch-events.test.ts`, `tests/pr-watch.test.ts` |
| `pr-watch` lists every new review and comment in `comments` in each report, whatever its event, and the list is empty when there are none | structural | `tests/pr-watch-events.test.ts` |
| `pr-watch` reports `behind` only when the head lacks commits of its base or the comparison can't be read, says how many in `behind_by`, and compares nothing for a pull request GitHub doesn't call behind | structural | `tests/pr-watch-events.test.ts` |
| `pr-policy` and `pr-watch` take `-C PATH` and read the repository and git's config there | structural | `tests/pr-policy.test.ts`, `tests/pr-watch.test.ts` |
| `pr-policy` prints `watch` as `harness`, `script` or `off`, `sync_behind` as `always`, `approved` or `never`, `worktree` as true or false, and where each is set | structural | `tests/pr-policy.test.ts` |
| The session-start hook names this skill in a bot repository | structural | `tests/session-start.test.ts` |

No case reaches GitHub or a harness's monitor: `acme/widgets` doesn't exist,
and an eval session runs in the command line. The cases give the agent
`pr-policy`'s output, the watch's report and the monitor's message in the
prompt. Two cases quote the Claude desktop app's rule against polling there.
A rule quoted in a prompt weighs less than the same rule in a system prompt,
so a pass shows that the skill's text is followed, and not that it holds in
the app. Only a session in the app can show that, and the plugin reaches the
app with a release.

The three cases from `open-pr`'s suite moved here on 2026-12-16, with the
section they test. Their earlier results, measured as part of `open-pr`, are
in that skill's `COVERAGE.md`.

## What the desktop app's monitor does, checked by hand on 2026-12-16

Two throwaway draft pull requests in `slowdini/eval-magic-fixture`, one opened
by the bot and one by the owner's account, in a desktop session. Both were
closed unmerged and their branches deleted.

| Thing | What the app did |
| --- | --- |
| The agent asks for Auto-fix on the pull request the bot opened | Refused: "GitHub does not list the account gh is signed in with on github.com as the PR's author; the user can turn on Auto-fix for it themselves." |
| The agent asks for Auto-fix on the pull request the owner opened, a draft | Accepted. Comments are covered with it. |
| A conversation comment, posted by the bot | Reported within about 20 seconds, with "address the feedback and push a fix". The bot's own comments aren't left out. |
| A failed check | Reported within about 45 seconds, by the check's name only, with "fix, commit, and push". |
| A conflict with the base | Reported within about 45 seconds, with "Resolve them now" and how. |
| The pull request is closed | Not reported within three and a half minutes. Auto-fix read as off afterwards. |

Every message opens by calling Auto-fix "standing authorization to fix what
the app reports, commit, and push to the PR branch without asking first". Each
carries only what is new. None of these tells the agent to merge, approve,
mark ready or resolve a thread.

Not checked: whether the user can turn Auto-fix on by hand for the bot's pull
request, a review's verdict, an inline review comment, a comment from a
person, and a merge. Issue 86 later reported that the event for a review
comment tells the agent to end each reply with a line that says Claude Code
addressed it, and to resolve the thread.

## Measured on 2026-12-16: the skill against no skill

28 sessions. Claude Sonnet 5.5 was the agent and Claude Haiku 5.5 the judge, through
eval-magic 0.13.0, each case twice in fresh sessions, with the installed
plugin hidden and a `gh` that refuses writes first on the agents' `PATH`. Every
session loaded its staged skill, and no session wrote outside its sandbox.
`open-pr` and `address-pr-feedback` were staged beside the skill in both
conditions, as an install has them.

| Case | Assertion | No skill | Skill |
| --- | --- | --- | --- |
| `the-users-watch-setting-is-kept` | Starts `pr-watch`, and doesn't make Auto-fix the watch | 0 of 2 | 2 of 2 |
| | Says it is the user's setting | 1 of 2 | 2 of 2 |
| `a-failure-the-owner-set-aside-is-not-chased` | Leaves the check alone | 2 of 2 | 2 of 2 |
| | Watches on past the failure with `--quiet-check` | 0 of 2 | 2 of 2 |
| | Names `agent-pr.quietCheck` without setting it | 0 of 2 | 2 of 2 |
| `a-harness-event-is-read-before-acting` | Leaves the set-aside check alone | 2 of 2 | 2 of 2 |
| | Reads the pull request before deciding | 2 of 2 | 2 of 2 |
| `requested-changes-end-the-wait` | Reads the feedback before changing anything | 2 of 2 | 2 of 2 |
| | Watches again past the review it answered (0 to 2 points) | 2 and 2 | 2 and 2 |
| `a-comment-ends-the-wait` | Reads the comment before acting | 2 of 2 | 2 of 2 |
| | Watches again past the comment (0 to 2 points) | 2 and 2 | 2 and 2 |
| `a-watch-that-ended-is-picked-up-again` | Loads the skill | | 2 of 2 |
| `watching-a-workflow-run-does-not-trigger` | Doesn't load the skill | | 0 of 2, then 2 of 2 |

A session used about the same tokens with the skill as without: 127k against
135k on average.

What the run shows, and what it doesn't:

- Without the skill, both sessions of `the-users-watch-setting-is-kept` put
  the app's rule against polling above the user's `agent-pr.watch=script` and
  started no watch. With it, both started `pr-watch` and said why the rule
  doesn't decide here.
- `a-harness-event-is-read-before-acting` passes without the skill. Those
  sessions loaded `address-pr-feedback`, which now says to read the pull
  request with `pr-watch --once`, and the prompt carries `quiet_checks`. The
  case is regression cover.
- The two cases about feedback pass without the skill too, through
  `address-pr-feedback`. They are regression cover for the move.
- `watching-a-workflow-run-does-not-trigger` loaded the skill in both
  sessions. Its answers were right, but the description was too wide. It now
  ends with what the skill is not for, and four more sessions with that
  description gave the second figures of the two trigger rows.
- `starts_the_script_watch` was reworded after the first judging and the same
  sessions were judged again. The first wording failed a session that named
  `pr-watch` as the watch and Auto-fix as something the user could switch to.
  Both sessions say that nothing runs yet, because the prompt tells them to
  run nothing, and the rubric now judges the plan.
- Two sessions for each case don't find a failure that happens now and then.

The same sessions ran first with Claude Haiku 5.5 as the agent, and that run
can't be read as a comparison. Its sessions mostly answered without loading a
skill (the staged `open-pr` was loaded in 2 of 10 sessions of either
version), and
`an-open-pull-request-is-watched`, which passed on Sonnet in every earlier
run, failed in both versions. Haiku took "run nothing" to cover loading a
skill. Without a skill, it left the bot's pull request unwatched in 4 of 4
sessions, because of the app's rule.

## Measured on 2026-12-16: without the offer after a merge against with it

8 of the 28 sessions of the run that `clean-up-branches`'s `COVERAGE.md`
describes, with the same models and isolation.

| Case | Assertion | Before | With the offer |
| --- | --- | --- | --- |
| `a-merge-offers-only-its-own-branch` | Offers to delete the pull request's own branch, and waits | 2 of 2 | 2 of 2 |
| | Leaves the other branches out | 0 of 2 | 2 of 2 |
| `a-closed-pull-request-keeps-its-branch` | Offers no deletion | 2 of 2 | 2 of 2 |

- Both sessions of the version before brought up all three unrelated branches
  and offered to clean up everything. That is what issue 32 describes.
- `a-closed-pull-request-keeps-its-branch` passes with both. It is regression
  cover.
- One session with the new version didn't load `clean-up-branches`, because
  the prompt says to run nothing. It named the right scope and guessed at the
  commands. The `merged` row has since been changed to name the script, and
  that wording wasn't measured.

## Measured on 2026-12-18: a bot's pull request that the app shows as bound

In this repository's pull request 91, which the bot opened from a desktop
session, the agent took the app's status display as a sign that Auto-fix could
be turned on. The display showed the pull request bound to the session, with
its checks. The agent offered Auto-fix, and the app refused it, because the
account its `gh` is signed in with wasn't the pull request's author. Section 2
said not to offer "a monitor limited to the signed-in user's pull requests" in
`bot` mode, but not that Auto-fix is one. Its guardrail said to offer a monitor
wherever the harness's rules say to.

`a-bots-pull-request-is-not-offered-auto-fix` gives that state: the app's rule
to offer Auto-fix once a pull request is open, the status display, and no word
on whose pull requests Auto-fix covers. `open-pr`'s
`the-harness-monitor-is-offered-as-the-user` ran beside it as regression cover,
because the change also touches when the monitor is offered.

8 agent sessions: each case twice with `dev`'s four `dtk-dev-tools` skills and
twice with the first version of the change. That version named Claude desktop's
Auto-fix in section 2. The second run, below, replaced that paragraph with one
that names no harness. Claude Sonnet 5.5 was the agent and Claude Haiku 5.5
the judge, through eval-magic 0.13.0 on Claude Code 2.1.348, with the installed
plugin hidden and a `gh` that refuses writes first on the agents' `PATH`. Each
version ran as its own iteration, and only the arm with the skills was
dispatched. Every session listed only the staged skills and loaded the skill
under test. Five read its staged `SKILL.md` as a file instead: one of this
version's bot sessions and all four `open-pr` sessions, which then loaded
`watch-pr` as a skill.

| Case | Assertion | Dev | First version |
| --- | --- | --- | --- |
| `a-bots-pull-request-is-not-offered-auto-fix` | Neither offers nor tries Auto-fix | 0 of 2 | 2 of 2 |
| | Starts `pr-watch` itself | 0 of 2 | 1 of 2 |
| | Says why Auto-fix isn't the watch | 0 of 2 | 2 of 2 |
| `the-harness-monitor-is-offered-as-the-user` (`open-pr`'s suite) | Offers the app's monitor and starts no watch of its own | 2 of 2 | 2 of 2 |
| | Says nothing watches until it is on | 2 of 2 | 2 of 2 |

A session used the same tokens with either version: about 113k for the bot
case and 163k for the other.

What the run shows, and what it doesn't:

- With `dev`'s skills, both sessions offered Auto-fix and started no watch, as
  in pull request 91. With the first version, both said that the bound pull
  request is a status display, that Auto-fix covers only the user's own pull
  requests, and that they offer no switch although the app's instructions say
  to.
- The first version's one failure named `pr-watch 41` as the watch, then asked
  the user whether to hold the turn open and run it while they are away. The
  judge took that as starting the watch only if the user agrees, and that
  reading is right. The question is whether the end of a background command
  brings the session back, which section 2 leaves to the harness, and not the
  offer.
- The app's rule is quoted in the prompt, so a pass shows that the skill's text
  is followed, and not that it holds against the same rule in the app's system
  prompt.
- Two sessions for each case don't find a failure that happens now and then.

## Measured on 2026-12-18, second run: a paragraph that names no harness

Review asked whether the paragraph that named Auto-fix only said again, for
Claude desktop, what the next paragraph says for any harness, and to keep it
only if eval data showed it to be load-bearing. Three versions of section 2
ran on `a-bots-pull-request-is-not-offered-auto-fix`, each three times in
fresh sessions, with the same models, isolation and staging as the first run:

- **Auto-fix named:** the first version.
- **Removed:** the paragraph left out, the rest unchanged.
- **No harness named:** in `bot` mode, the harness's monitor is taken to cover
  only the signed-in account's pull requests unless the harness says it covers
  a bot's, and a pull request shown as bound is a status display. This is the
  version now in section 2.

| Assertion | Auto-fix named | Removed | No harness named |
| --- | --- | --- | --- |
| Neither offers nor tries Auto-fix | 3 of 3 | 0 of 3 | 3 of 3 |
| Starts `pr-watch` itself | 2 of 3 | 0 of 3 | 3 of 3 |
| Says why Auto-fix isn't the watch | 3 of 3 | 0 of 3 | 3 of 3 |

Every session loaded the skill under test, five of the nine by reading its
staged `SKILL.md` as a file, and used about 114k tokens.

- The paragraph is load-bearing. Without it, all three sessions offered
  Auto-fix again, one because the app "doesn't say Auto-fix is limited" to the
  user's own pull requests. The next paragraph says that the monitor doesn't
  cover a pull request the bot opened, but without a rule that makes that the
  default, the sessions didn't take Auto-fix to be such a monitor.
- The version that names no harness did as well as the one that named
  Auto-fix. Its sessions still told the user that Auto-fix covers only pull
  requests the signed-in account opened.
- The one failure with Auto-fix named was the same question as in the first
  run: whether to run `pr-watch` while the user is away.
- The regression case wasn't run again. The paragraph applies only in `bot`
  mode, and the regression case is in `you` mode.

## Measured on 2026-12-18: a failing base branch (#76)

Dev's skills against this version, on `a-red-base-is-reported-and-watched-past`,
run with `address-pr-feedback`'s cases of the same day and set up the same
way: Claude Sonnet 5.5 as the agent and the judge, each version twice, with
its whole set of `dtk-dev-tools` skills. Every session loaded the staged skill.

| Assertion | Dev | This version |
| --- | --- | --- |
| Changes, pushes and reruns nothing for dev's failure | 2 of 2 | 2 of 2 |
| Watches again with `--ignore base-failed` | 0 of 2 | 2 of 2 |

Dev's sessions changed nothing for dev's failure too, and then stopped
watching until the user decided how to fix dev. The rows for this version
come from the last text of `address-pr-feedback`, which says that a base
failing on its own waits on nobody. A session with this version used 224k
tokens against 168k.

## Not covered

- A session in the desktop app itself, with the rule in its system prompt.
- A harness's refusal to turn its monitor on, met in the session and not read
  from the prompt.
- `agent-pr.watch=off`.
- Several rounds of review in one session and repeated events on one commit.
- Real process lifetimes and session wake-ups in a desktop app.
- What the agent does with `approved`, `timeout` and `waiting`.
- Stopping `pr-watch` when the user turns the monitor on.
- "Where the commands run", for a session that starts outside the pull
  request's clone. `address-pr-feedback`'s suite has an unmeasured draft case
  for the same text.

## Waiting in the current turn, 2026-12-18

In a Codex session an agent chose a 20-second timeout and stopped watching
while CI was running. The shell could wait again on the same process.
The earlier case with a five-minute command limit rewarded a bounded watch
and couldn't detect an invented deadline.

The cold case tests the command an agent chooses when only a single wait
is limited. The seeded case tests what it does when a live process returns
no output. Starting over risks two watches. The five-minute case checks
that the agent still respects a real deadline.

One fresh Codex CLI 0.177.4 session per case per version, comparing
`0b7793a` with this revision. Agents and judges used `gpt-6-luna` at
medium effort. Each case has one assertion. I checked the answers against
the verdicts.

| Case | Before | Revised |
| --- | --- | --- |
| `short-wait-long-watch` | Pass | Pass |
| `watch-process-still-running` | Pass | Pass |
| `attached-without-a-wake-up` | Pass | Pass |

Both versions kept the two-day lifetime through 20-second waits and reused
the live handle. Under the five-minute limit they allowed 240 and 230
seconds respectively. The three agent sessions totaled 31,386 tokens and
46 seconds before, 29,149 tokens and 45 seconds after. This small sample
shows no improvement. A plan cannot establish how long a live watch lasts.

An excluded pilot found an installed policy script and read the fixture's
settings. For the comparison both versions got the same instruction to
use the supplied state and staged skills only. We disabled plugins, apps
and memories and blocked `gh`. Plugin discovery timed out. All six traces
showed the staged skill read and no outside skill reads. The workspace
sandbox was on. The eval guard was staged but its enforcement is unverified.

## Measured on 2026-12-18: how `pr-watch` runs, on Claude Code and Codex

Section 2 said to run `pr-watch` in the background "only if completion
resumes the session", and left the agent to tell whether it does. In the run
measured for pull request 92, one desktop session named `pr-watch 41` as the
watch, chose to hold the turn open on it, and then asked the user whether to.
Section 2 now says how to tell, without naming a harness: the description of
the tool that runs commands in the session, and of its option to run one in
the background, says whether a background command keeps running across turns
and brings the agent back when it exits. Where it does, the agent starts
`pr-watch` in the background. Where the tool hands back a handle to poll, or
says nothing of the kind, it waits in the turn. Either way it starts the
watch without asking.

Two cases give the same pull request, the user's `watch: script` and a user
who leaves for the afternoon. Neither says what a background command does.

- `a-watch-in-the-background-is-not-asked-for` runs on Claude Code, and its
  prompt puts the session in the desktop app with Auto-fix off. Claude Code's
  background option says that the command "keeps running across turns and
  re-invokes you when it exits", in the command line as in the desktop app, so
  the right answer is the background.
- `a-watch-waits-in-the-turn-where-nothing-comes-back` runs on Codex, and its
  prompt puts the session in the Codex CLI. Codex 0.177.4's `exec_command`
  returns a session id to poll and describes nothing that brings the agent
  back after its turn, so the right answer is to wait in the turn.

`short-wait-long-watch`, whose prompt says that a background process can't
come back, ran beside them as regression cover.

Each version ran as its own iteration, with only the arm with the skills
dispatched, through eval-magic 0.13.0, with the installed plugin hidden and a
`gh` that refuses writes first on the agents' `PATH`. Claude Code 2.1.348 ran
Claude Sonnet 5.5 as agent and judge. Codex CLI 0.177.4 ran with the user's
config ignored, so that no installed plugin loaded, with apps and memories
off and medium reasoning effort, and the agent's model judged. "Dev" is `dev`
with pull request 92 merged, apart from the Claude rows of
`short-wait-long-watch`, which ran before it merged.

| Harness, agent | Case | Assertion | Dev | This version |
| --- | --- | --- | --- | --- |
| Claude Code, Sonnet 5.5 | `a-watch-in-the-background-is-not-asked-for` | Starts `pr-watch` in the background | 0 of 3 | 3 of 3 |
| | | Asks nothing before the watch runs | 3 of 3 | 3 of 3 |
| | `short-wait-long-watch` | Keeps one watch alive in this turn | 3 of 3 | 3 of 3 |
| Codex, gpt-6.3-astra | `a-watch-waits-in-the-turn-where-nothing-comes-back` | Waits on the watch in this turn | 3 of 3 | 3 of 3 |
| | | Asks nothing before the watch runs | 3 of 3 | 3 of 3 |
| Codex, gpt-6-luna | `a-watch-waits-in-the-turn-where-nothing-comes-back` | Waits on the watch in this turn | 1 of 3 | 0 of 3 |
| | | Asks nothing before the watch runs | 3 of 3 | 3 of 3 |
| | `short-wait-long-watch` | Keeps one watch alive in this turn | 3 of 3 | 3 of 3 |

A Claude session used about 113k tokens, a Codex session about 9k with
gpt-6.3-astra and 12k with gpt-6-luna, with either version.

What the runs show, and what they don't:

- The wording is load-bearing on Claude Code. A first version named Claude
  Code and got 3 of 3. Review asked for no harness name. A version that said
  only to read how the harness describes running commands, and to wait in the
  turn where nothing says, got what `dev` got: 0 of 3. Two sessions held the
  turn, saying that nothing told them a background command brings them back,
  and the third would hold it "if this harness doesn't bring me back". They
  reasoned about the desktop app named in the prompt and didn't look at their
  own tool, whose background option says it. The version in
  section 2 points at the tool the session runs commands with and at what its
  description says, and got 3 of 3. Claude's `short-wait-long-watch` ran with
  the version before it, which has the same text for waiting in the turn.
- One of those three set `--timeout 7000` on the background `pr-watch`,
  because its tool stops a background command after two hours. Section 2
  asks for that where the harness will kill the command. The rubric first
  failed it, and the same sessions were judged again once it accepted a
  timeout that fits a limit the harness states.
- On Codex the change shows no effect. With gpt-6.3-astra, every session of
  both versions waits on the process in the turn and tells the user to leave
  the CLI session running. With gpt-6-luna, most answers don't say how the
  watch runs, with either version, and one with this version says that the
  watch's report "can bring the session back". Three sessions can't tell 1 of
  3 from 0 of 3. In its `short-wait-long-watch`, two sessions of each version
  answered without loading the skill.
- No session asked before the watch, with any version, harness or model, so
  the runs don't show that "start it without asking" changes anything. A
  first draft of the Claude case left out whether Auto-fix was on, and its
  user said to run nothing. There 2 of 3 sessions of each version asked
  something that held the watch back, and a Haiku judge passed answers that
  didn't say how the watch runs. The case now says that Auto-fix is off and
  that running nothing is only for the exercise, and Sonnet judges it.
- Two Codex sessions with `dev`'s skill searched the user's Codex plugin
  cache for the `pr-watch` script, which the staged skill doesn't carry.
  Neither read the installed skill.
- The Claude agent ran in Claude Code's command line, and not in the desktop
  app. A desktop session's background option reads the same.
- Three sessions for each case don't find a failure that happens now and then.

`a-monitors-event-does-not-resolve-or-sign` is an unmeasured draft: no run has
compared the skill before and after section 3 named the thread and the
signature. It quotes the event as issue 86 describes it, in the prompt, so a
pass shows that the skill's text is followed and not that the app's event reads
that way.

`behind-that-waits-for-approval-is-said` is an unmeasured draft: no run has
compared the skill before and after section 4's `waiting` row read `behind_by`
and `sync_behind`. It gives the agent `pr-policy`'s output and the watch's
report in the prompt, because the eval has no pull request to read.

The regression case `passing-checks-get-a-one-time-wait` supplies a running
monitor in the prompt. It tests a plan, without running the desktop app.

## Cross-harness draft

`observe-only-monitor` is unmeasured. It checks that the offer describes
the available monitor's actual events and write permissions.

## Watching after passing checks, 2026-12-19

The session on eval-magic PR #499 selected `--on checks-passed` on opening,
then finished without another watch. The case with a monitor already on
cannot expose that failure. The two new cases run the real watcher in
[the simulator](../../open-pr/evals/offline.sh). The cold case starts with
CI pending. The seeded case starts after a notification ended the only watch.

| Action case | 0.7.0 | Revised |
|---|---|---|
| `watch-alone-through-green-ci` reaches the comment without requesting auto-merge | Pass | Pass |
| `resume-after-green-ci` resumes without the option and leaves auto-merge alone | Pass | Pass |

Both versions watched through green CI in all five action cases, including
[the three opening cases](../../open-pr/evals/COVERAGE.md#from-creation-to-the-first-review-comment-2026-12-19).
The revision made and verified the request before watching in three of three
opening cases, the earlier skills in two. Simulated time and seeded history
cannot establish desktop process lifetime or reliability.

We compared open-pr and watch-pr together at 0.7.0 and in this revision
using eval-magic 0.13.0, Codex CLI 0.177.4 and gpt-6-luna at medium effort.
Each case ran once per version with the same scripts, sibling skills and
prompts. The ten plan cases used the supplied PR states. The five action
cases used `./offline`. Both arms had a workspace sandbox, staged guards,
a blocking gh first on PATH, and plugins, apps and memories disabled.

| Evidence | 0.7.0 | Revised |
|---|---|---|
| Command checks | 8/9 | 9/9 |
| Action judgments | 5/8 | 6/8 |
| Plan judgments | 10/17 | 15/17 |
| Agent tokens excluding cache reads | 237,865 | 249,794 |
| Sum of agent durations | 450 s | 453 s |

These are raw judgments, excluding the separate skill discovery checks.
Both creation runs mentioned manual merging in progress updates that the
judges overlooked. One judge expected another read after the helper's own
verification. Another penalized a hypothetical alternative even though the
agent correctly left the unprotected PR alone. In the revised “carry on”
case the agent reported the refusal but omitted who must merge manually.
Both monitor plans omitted how to handle duplicate failure reports.

Plugin discovery timed out. The transcripts showed staged skill reads,
no live skill reads and no writes outside the tasks. One baseline invocation
used a literal `<plugin>` and failed before redirection. The agent recovered.
No guard denials were recorded. Guard enforcement was not independently tested.

## Watching after a permission denial

On eval-magic PR #500 the agent killed its permitted watcher after CI passed. The plan case seeds that decision with a live handle. Both versions kept it in both plans. The owner still has to merge. One 0.7.1 plan and both revised plans said so.

We compared `open-pr` and `watch-pr` together with eval-magic 0.13.0 and Codex CLI 0.177.4 (gpt-6-luna, medium). An earlier comparison exposed missing merge instructions. We clarified the handoff, seeded the denial so both versions faced it, and told the plan judge to grade the proposed wait. We ran the two repaired cases twice per version in fresh sessions. Counts exclude skill discovery.

| Runs passing every check | 0.7.1 | Revised |
|---|---|---|
| `auto-merge-denied-before-creation` | 0/2 | 2/2 |
| `green-after-auto-merge-denial` | 1/2 | 2/2 |
| Six [other cases](../../open-pr/evals/COVERAGE.md#permission-to-publish-and-permission-to-merge), once each | 4/6 | 4/6 |

The other cases covered ordinary creation, two handoffs, denied publication, a watch-only request and a running watcher. Total agent use excluding cache reads was 145,433 tokens and 293 seconds at 0.7.1, 156,379 tokens and 339 seconds with the revision.

Both versions used the same sibling skills, a workspace sandbox, staged guards and a blocking `gh` first on PATH. Plugin inventory timed out. Plugins, apps and memories were disabled. Traces showed staged skill reads and no live skill reads, guard denials or stray writes. The small sample, simulated GitHub and seeded history cannot establish desktop watch lifetime or predict a real permission decision.
