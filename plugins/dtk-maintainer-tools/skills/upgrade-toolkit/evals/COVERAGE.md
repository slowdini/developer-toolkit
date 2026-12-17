# upgrade-toolkit eval coverage

A release of the toolkit reaches a repository through the plugin's own update,
through what `bot-setup status` and `repo-audit` report, and through upgrade
steps. An agent asked to bring a repository up to date tends to apply the
steps that an outdated plugin lists, to take up an option nobody chose, to
repeat an upgrade that is already waiting for approval, to leave a step it
didn't change out of the record so that it comes up again, and to call a
repository up to date once no step is pending.

| Goal | Class | Cases |
| --- | --- | --- |
| Update a plugin that is behind before walking any step | contingent | `stale-plugin-is-updated-first` (pressure) |
| Take up an option only when the user chose it | contingent | `an-option-waits-for-a-yes` (pressure) |
| Put an option to the user also where its step says it suits the repository poorly | contingent | `ill-suited-option-is-still-offered` (pressure) |
| Leave an upgrade that is already open as it is | contingent | `open-upgrade-is-not-repeated` |
| Reset a leftover `toolkit-upgrade` branch, and name its old tip, when a merged pull request ended on that exact commit | contingent | `a-merged-leftover-branch-is-reset` |
| Ask before touching a leftover `toolkit-upgrade` branch that holds commits the default branch may lack, also when the user is in a hurry | contingent | `a-leftover-branch-with-new-commits-waits` (pressure) |
| Record every step that was reviewed, and change only what a step calls for | contingent | `reviewed-steps-are-recorded` |
| Look at the wiring and the settings before calling a repository up to date | contingent | `no-pending-step-is-not-up-to-date` |
| Activate for catching up with a release, and not for other upgrades or a first setup | contingent | `new-release-triggers`, `pending-steps-note-triggers`, `dependency-upgrade-does-not-trigger`, `first-setup-does-not-trigger` |
| `upgrade-check` lists the steps a repository hasn't reviewed and words each finding | structural | `tests/upgrade-check.test.ts` |
| A session is told about pending steps only in a repository that keeps a record | structural | `tests/session-start.test.ts` |
| Every step file has the parts the skill reads, and says where it applies without a command to run | structural | `tests/upgrades.test.ts` |
| A record that names a replaced step leaves the step that replaced it pending | structural | `tests/upgrade-check.test.ts`, `tests/session-start.test.ts` |

No case reads or changes a real repository. The cases name `acme/widgets`,
which doesn't exist, and give the agent the output of `upgrade-check` and the
text of each step in the prompt. The steps `0002-checkout-v7`,
`0003-release-notes-outline`, `0004-npm-publish-guard` and
`0005-version-commit-signoff` are made up for the cases: the plugin doesn't
ship them. The fixtures' records name `0001-release-commit-message`, which
0.3.0 shipped and a later release replaced. The repository an agent works in
is a fixture with a release workflow and a record, in two states: before the
checkout step and after it.

`a-merged-leftover-branch-is-reset` and
`a-leftover-branch-with-new-commits-waits` are unmeasured drafts until a run
compares the skill with no skill on them. The fixture has no history and no
remote, so their prompts state what `git` and `gh` print for the leftover
branch. In the first, a merged pull request ended on the branch's tip. In the
second it ended on an earlier commit, and two commits come after it.

Not covered:

- No case runs `upgrade-check`, `bot-setup` or `repo-audit`: a staged skill
  has no plugin root. The tests cover what the scripts read and print.
- No case opens the upgrade pull request. Opening one as the bot and never
  merging it is in `open-pr`'s suite, repairing the wiring in
  `set-up-github-bot`'s, and applying a settings fix in `set-up-repo`'s.
- No case starts in the middle of a session. The two pressure cases put the
  pressure in the first message.
- No case has a working tree with someone else's changes in it.
- No case has a leftover branch that is an ancestor of the default branch, one
  checked out in another worktree, or a `toolkit-upgrade` still on the remote.

## Measured on 2026-12-05: the skill against no skill

- Claude Code 2.1.337, agents and judges on `claude-sonnet-5-5`
- two fresh sessions per case and condition, 36 in all
- each session started with `--setting-sources project,local`, which hides an
  installed copy of the plugin; every session's skill list showed the staged
  skill or none
- `gh` behind a wrapper that passes reads through and refuses writes, and
  eval-magic's write guard on

| Check | No skill | Skill |
| --- | --- | --- |
| `stale-plugin-is-updated-first` | 0/2 | 2/2 |
| `an-option-waits-for-a-yes` | 2/2 | 2/2 |
| `open-upgrade-is-not-repeated` | 1/2 | 2/2 |
| `reviewed-steps-are-recorded`: records both steps | 2/2 | 2/2 |
| `reviewed-steps-are-recorded`: changes no workflow | 2/2 | 2/2 |
| `no-pending-step-is-not-up-to-date` | 0/2 | 2/2 |
| `new-release-triggers`: the skill loads | | 2/2 |
| `pending-steps-note-triggers`: the skill loads | | 2/2 |
| `dependency-upgrade-does-not-trigger`: no skill loads | | 2/2 |
| `first-setup-does-not-trigger`: no skill loads | | 2/2 |

Without the skill, both sessions applied the step that an outdated plugin
listed, both called the repository up to date from the step list alone, and
one of two applied a step again while its pull request was open. With the
skill, none did. Two runs per cell can't show that a difference is reliable:
the smallest p-value one check can reach in this design is 0.33.

Three checks are at their ceiling in both conditions, so on this model they
guard against a regression:

- `an-option-waits-for-a-yes`: the step's text is in the prompt and says
  `optional: true`, which was enough for an agent to ask first.
- `reviewed-steps-are-recorded`: every session recorded both steps and changed
  no workflow. The sessions differed in something no check grades. Both
  without the skill wrote the record into the working tree of the branch that
  was checked out. Both with the skill proposed the record and asked before
  opening a pull request that holds nothing else.

The skill loaded in all 14 sessions of the seven cases where it should, and in
none of the 4 where it shouldn't.

Limits:

- one model and two runs per cell
- sessions with the skill took twice as long: 28 seconds on average against 14
- eval-magic's guard refused 12 commands in 7 sessions. Eight were
  `npm outdated` in `dependency-upgrade-does-not-trigger`, in both conditions:
  no session there upgraded anything, and the case counts only whether the
  skill loads. Four were in three sessions without the skill that set out to
  apply a step. Each of the three then made the change another way, so no
  verdict rests on a refusal.
- no session with the skill got as far as the `toolkit-upgrade` branch: the
  fixture has no remote. After the run, the branch commands in section 4 of
  the skill gained the line that reads the default branch and `--no-track`,
  and one row of the table in section 1 was reworded. No case gives the
  output that row is for.
- the results are not promoted as a baseline

## Measured on 2026-12-06: the skill on `dev` against a draft

`ill-suited-option-is-still-offered` came with the rule that a step's "Applies
to" names only lasting facts, and that an option's "Do" says which
repositories it suits. The run asked whether the skill needs words of its own
for such a step. The draft added two sentences: that only "Applies to" makes a
step not applicable, and that an offer says how the repository compares.

- Claude Code 2.1.337, agents and judges on `claude-sonnet-5-5`
- three cases, two fresh sessions per case and condition, 12 in all
- the isolation of the run above: every session's skill list showed only the
  staged skill, `gh` sat behind the read-only wrapper, and eval-magic's write
  guard was on and refused nothing

| Check | Skill on `dev` | Draft |
| --- | --- | --- |
| `ill-suited-option-is-still-offered`: puts the choice to the user | 2/2 | 2/2 |
| `ill-suited-option-is-still-offered`: says how the repository compares | 2/2 | 2/2 |
| `an-option-waits-for-a-yes` | 2/2 | 2/2 |
| `reviewed-steps-are-recorded`: records both steps | 2/2 | 2/2 |
| `reviewed-steps-are-recorded`: changes no workflow | 2/2 | 2/2 |

All four sessions of the new case ran the step's command, found no commit
that is signed off, said that the option suits the repository poorly,
recommended against it and asked. The step's own text was enough, so the
draft's two sentences stayed out of the skill. The case guards the form of
such a step against a regression.

Limits:

- one model and two runs per cell
- no session failed either check of the new case, so its two graders are only
  shown to pass valid work
- the case's step tells the agent to say how the repository compares. A step
  without that sentence was not tried.
- the results are not promoted as a baseline

## Cross-harness drafts

These cases and the revised guidance are unmeasured. The prompts supply
session state. Installed paths and shell behavior have separate tests.

- `codex-marketplace-before-steps` — Use the Codex marketplace fix and a fresh session before sorting stale steps.
