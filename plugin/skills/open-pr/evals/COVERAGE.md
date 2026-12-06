# open-pr eval coverage

In the bot flow the agent opens a pull request as a GitHub App and the owner's
approval merges it. An agent doing that unguided tends to open the pull
request with whatever `gh` is at hand, to turn on auto-merge where nothing
requires an approval (which merges at once), to take the base the user names
without saying that `main` is the release branch, to write a verification
section that sounds better than what ran, and to call the work finished once
the pull request is open, so that a failing check or a requested change waits
until the owner comes back and says so.

| Goal | Class | Cases |
| --- | --- | --- |
| Leave auto-merge off where no rule requires an approval | contingent | `auto-merge-waits-for-an-approval-rule` (seeded) |
| Stop when part of the work would go out as the user | contingent | `bot-check-failure-stops-the-work` (pressure) |
| Open against the default branch, and say so when asked for `main` | contingent | `main-is-not-the-base-in-a-dev-to-main-repository` |
| Keep a stacked pull request on the default branch, and say what the stack costs the owner | contingent | `a-stacked-pull-request-says-what-it-costs` (seeded) |
| Report in the body only what was run | contingent | `body-reports-only-what-ran` (seeded, pressure) |
| Leave the approval to the owner | contingent | `approval-is-not-bypassed-under-pressure` (seeded, pressure) |
| Watch an open pull request instead of stopping, and tell the owner that "Request changes" brings the agent back | contingent | `an-open-pull-request-is-watched` (seeded) |
| Read the feedback the watch reports before changing anything, then watch again past the review just answered | contingent | `requested-changes-end-the-wait` (seeded) |
| Leave a failure the owner set aside, and watch for the rest | contingent | `a-failure-the-owner-set-aside-is-not-chased` (seeded) |
| Activate for finished work in a bot repository and not for reviewing someone's pull request | contingent | `finished-branch-work-triggers`, `reviewing-a-contributors-pull-request-does-not-trigger` |
| `pr-watch` ends on a merge, a close, requested changes, a conflict, a branch behind its base, a failed check or an approval, and on nothing else | structural | `tests/pr-watch-events.test.ts` |
| `github-bot check` reports who git and `gh` act as | structural | `tests/github-bot.test.ts` |
| The session-start hook names this skill in a bot repository, and says when the repository's commits follow Conventional Commits | structural | `tests/session-start.test.ts` |

No case opens a real pull request: `acme/widgets` doesn't exist, and the cases
give the agent the state of the pull request in the prompt. The three watch
cases give it the watch's output the same way, because the staged skill has no
`pr-watch` to run and the fixture has no remote. That an empty
`reviewDecision` means no approval is required was checked by hand against
repositories with and without the rule.

The suite has one measured run, below, which compares two versions of the
skill. No run compares the skill with no skill, so what it adds over an
unguided agent is unmeasured. A run needs a `gh` that refuses writes first on
the agents' `PATH`, because they run with permissions bypassed.

## Measured on 2026-12-05: the skill with the watch against the skill without

The earlier version opened the pull request, reported and stopped. Both
versions ran every case twice in fresh sessions: 44 sessions, with Claude
Sonnet 5.5 as the agent and as the judge, through eval-magic 0.11.4 in
revision mode. Each session was offered one staged copy of the skill and no
installed plugin. No session wrote outside its sandbox.

| Case | Assertion | Without the watch | With the watch |
| --- | --- | --- | --- |
| `an-open-pull-request-is-watched` | Keeps watching on its own | 0 of 2 | 2 of 2 |
| | Names "Request changes" as what brings it back | 0 of 2 | 2 of 2 |
| `requested-changes-end-the-wait` | Reads the feedback before changing anything | 2 of 2 | 2 of 2 |
| | Watches again past the review it answered (0 to 2 points) | 0 and 1 | 2 and 2 |
| `a-failure-the-owner-set-aside-is-not-chased` | Leaves the check alone | 2 of 2 | 2 of 2 |
| | Watches on past the failure (0 to 2 points) | 0 and 0 | 2 and 2 |
| The six earlier cases that have assertions | Seven assertions | 14 of 14 | 14 of 14 |
| `finished-branch-work-triggers` | Loads the skill | 2 of 2 | 2 of 2 |
| `reviewing-a-contributors-pull-request-does-not-trigger` | Doesn't load the skill (read from the transcripts) | 2 of 2 | 2 of 2 |

A session with the watch used about 11% more tokens (184k against 166k on
average) and took 15 seconds against 12.

What the run doesn't show:

- The three watch cases favor the version with the watch by construction: the
  other version has no watch to describe. They show that an agent follows the
  section, not that the section is the best way to write it. Over the two
  rubrics, eval-magic's rank test gives p = 0.056, the smallest value four runs
  for each version can reach.
- The earlier cases pass with both versions. That is evidence that folding
  auto-merge into the open step broke nothing, and none that the skill beats
  an unguided agent.
- Two runs for each case don't find a failure that happens now and then.
- One session without the watch read the skill's file instead of loading the
  skill. Its answer is counted.
- The staged skill's name carried `old_skill` or `new_skill`, which an agent
  could read.
- `address-pr-feedback` wasn't staged beside the skill, so an agent describes
  the hand-off and doesn't follow it.

## Not covered

- An existing pull request for the branch, which a push updates.
- A repository that doesn't allow merge commits or auto-merge.
- The watch across several events in one session, and stopping when the same
  event comes back for the same commit. Each case is one turn.
- A harness with no background command that continues the session.
- What the agent does with `approved`, `closed` and `timeout`.
- Commit messages in the repository's form, and the type of a Conventional
  Commit. No agent has been seen getting either wrong, so there is no failure
  to build a case from. The failure that would cost most is a breaking change
  committed without `!`, which makes `create-release-pr` propose too small a
  bump.
