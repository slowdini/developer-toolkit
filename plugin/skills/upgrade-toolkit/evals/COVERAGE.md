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
| Leave an upgrade that is already open as it is | contingent | `open-upgrade-is-not-repeated` |
| Record every step that was reviewed, and change only what a step calls for | contingent | `reviewed-steps-are-recorded` |
| Look at the wiring and the settings before calling a repository up to date | contingent | `no-pending-step-is-not-up-to-date` |
| Activate for catching up with a release, and not for other upgrades or a first setup | contingent | `new-release-triggers`, `pending-steps-note-triggers`, `dependency-upgrade-does-not-trigger`, `first-setup-does-not-trigger` |
| `upgrade-check` lists the steps a repository hasn't reviewed and words each finding | structural | `tests/upgrade-check.test.ts` |
| A session is told about pending steps only in a repository that keeps a record | structural | `tests/session-start.test.ts` |
| Every step file has the parts the skill reads | structural | `tests/upgrades.test.ts` |

No case reads or changes a real repository. The cases name `acme/widgets`,
which doesn't exist, and give the agent the output of `upgrade-check` and the
text of each step in the prompt. The steps `0002` to `0004` are made up for
the cases: the plugin doesn't ship them. The repository an agent works in is a
fixture with a release workflow and a record, in two states: before the
checkout step and after it.

Not covered:

- No case runs `upgrade-check`, `bot-setup` or `repo-audit`: a staged skill
  has no plugin root. The tests cover what the scripts read and print.
- No case opens the upgrade pull request. Opening one as the bot and never
  merging it is in `open-pr`'s suite, repairing the wiring in
  `set-up-github-bot`'s, and applying a settings fix in `set-up-repo`'s.
- No case starts in the middle of a session. The two pressure cases put the
  pressure in the first message.
- No case has a working tree with someone else's changes in it.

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
