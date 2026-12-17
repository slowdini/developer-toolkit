---
name: set-up-repo
description: Use when a GitHub repository needs the settings that make an agent's pull requests wait for passing checks and a reviewer's approval — setting up a new repository, adopting one that already has branch protection or rulesets, or checking whether one has drifted. Also when a pull request merged without review, can't merge, or auto-merge isn't offered, for a repository's security settings such as Dependabot, secret scanning and a security policy, and for giving a repository releases through a dev-to-main release pull request.
---

# Set up a repository

`<plugin>` is the absolute directory two levels above this skill's directory.
Substitute it in paths below. Keep the target repository as your working directory.
Where skills have no namespace, use the name after `:` in `plugin:skill`.

An agent that opens pull requests is half of the flow. The repository supplies
the other half: a required check, so that nothing merges with failing CI, and,
where someone reviews, a rule that a pull request waits for their approval,
with auto-merge so that the approval is the only click.

This skill compares a repository with that baseline and applies what the user
picks. The baseline also covers security settings and, for a repository that
wants it, releases through a `dev` to `main` pull request. Use these full paths even when
a finding gives just the program name.

- `"<plugin>/scripts/repo-audit"` reads the repository and prints findings.
- `"<plugin>/scripts/repo-apply"` changes one piece of it.

Both run `gh` as the user, also in a session where `gh` otherwise acts as a
bot, because only an admin may read or change these settings.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Guardrails

- `repo-audit` and `repo-apply --dry-run` only read. Run them without asking.
- `repo-apply` without `--dry-run` changes the repository for everyone who uses
  it. PAUSE first, showing the dry run's output. The answer covers the commands
  shown in that question and nothing after them. A request to hurry, or not to
  ask, is not an answer to it.
- Fix what the user picked. A finding the user didn't pick stays, and so does
  everything the audit didn't flag.
- A file reaches the repository through a pull request, never through a push
  to the default branch.
- A fix that starts with `manual:` is the user's to make. Give them the
  command. That covers everything with a token or a secret, removing classic
  branch protection and changing which branches a ruleset covers.
- Never ask for a token and never put one in a command. A token the user
  pastes into the conversation is not to be used: it is in the transcript, so
  they revoke it and set the next one in their own terminal.
- When `repo-apply` refuses, a person has to decide something. Don't reach the
  same end another way: no API calls of your own, no guessed `--ruleset`.
  Read [adopting an existing setup](references/adopting-an-existing-setup.md).
- When a program says it couldn't read something, nothing was changed. Run it
  again. An answer GitHub didn't give is not a setting that is off.

## Checklist

Before starting, copy the checklist into the task tracker or, if unavailable,
track it in the conversation.

- [ ] Find out who approves pull requests into the default branch
- [ ] Audit the repository
- [ ] Show the findings with what each fix would change, and agree what to fix
- [ ] Apply the agreed settings in order
- [ ] Put the agreed file changes in a pull request
- [ ] Hand over the manual fixes
- [ ] Audit again and report

## 1. Find out who approves

Layer A depends on who approves pull requests into the default branch:

| Who approves | `--approvals` |
|---|---|
| The owner approves a bot's pull requests. A clone that commits as a bot has a `git config user.email` that ends in `[bot]@users.noreply.github.com`. | 1, the default |
| Teammates review each other's. | 1 |
| Nobody: the user merges their own pull requests. | 0 |

Take it from the request or the clone. When neither says, PAUSE and ask,
unless the user asked only for a report. Then audit with the default and say
in one line that the audit assumed someone approves.

GitHub doesn't let anyone approve their own pull request. A rule that asks for
an approval that nobody gives leaves only an admin's bypass to merge with, and
auto-merge never fires. With 0, pass `--approvals 0` to `repo-audit`. The fixes
it prints keep it.

## 2. Audit

```sh
"<plugin>/scripts/repo-audit"              # the clone you are in
"<plugin>/scripts/repo-audit" OWNER/REPO   # any other repository
```

It prints `findings`, each with a `layer`, an `id`, a `summary` and:

| `ok` | Means | Report it as |
|---|---|---|
| `true` | Matches the baseline. | A count. |
| `false` | Differs. `fix` says what would change it. | The summary and the fix. |
| `null` | Couldn't be told from here. The summary says why. | "Not checked", with the reason. It is not a problem and has no fix. |

| Layer | What it is | Who needs it |
|---|---|---|
| A | Pull requests into the default branch pass their checks and, where someone approves, wait for that approval, then merge themselves. | Every repository an agent opens pull requests in. |
| B | Releases through a `dev` to `main` pull request. | Only a repository that releases that way. |
| C | Security settings and files. | Any repository. It doesn't depend on A or B. |

If `rulesets-available` is `false`, nothing in layer A can be applied. Read
[adopting an existing setup](references/adopting-an-existing-setup.md) before
going on.

## 3. Agree what to fix

For each `false` finding in layers A and C whose `fix` is a `repo-apply`
command, run that command with `--dry-run`. Several findings share one command;
run each command once. Add `--repo OWNER/REPO` outside the clone.

`repo-apply ruleset default --check NAME` needs the name of a check. Don't
guess it, and don't take it from the baseline:

1. Read the workflows in `.github/workflows/` that run on `pull_request`.
2. NAME is a job's `name:`. A job without one reports under its id.
3. A job with a matrix reports one check per combination, and a job that calls
   another workflow reports as `CALLER / JOB`. Require a job that is neither.
4. With no such workflow, leave `--check` out and say that
   `default-required-check` stays open until the repository has CI.

Layer B is a choice, not a default. Where the repository doesn't release
through a `dev` to `main` pull request (`default-branch-dev` and
`release-workflows` are both `false`), say that in one line, list none of its
findings as things to fix, and mention that the flow can be set up. Where the
user wants the flow or the repository has it, read
[setting up the release flow](references/release-flow.md) now: its fixes span a
pull request and have an order of their own, which the PAUSE has to show.

PAUSE with:

- the `false` findings by layer, each in a line of plain words
- for each `repo-apply` command, what its dry run says would change, with
  every note it prints. A note is there because the change reaches further
  than its own line says: other branches, a ruleset's older rules, workflows
  that lean on the default token.
- the files a pull request would add
- the manual fixes
- the findings that were not checked, in one line

Ask which of these to fix.

## 4. Apply the settings

Run the agreed commands in this order. Each depends on the one before it.

1. `repo-apply ruleset default`, with its `--check` options
2. `repo-apply flags`. It leaves auto-merge off while no approval is required,
   because auto-merge would then merge a pull request as soon as its checks
   pass. Its dry run therefore doesn't list auto-merge before step 1 has run;
   say at the PAUSE that this step turns it on. With `--approvals 0` it leaves
   auto-merge as it is.
3. `repo-apply security`

Stop at the first command that fails and report what it printed.

Layer B's commands, `default-branch dev`, `ruleset main`,
`ruleset main-updates` and `release-environment`, are not part of this order.
[Setting up the release flow](references/release-flow.md) says
where each goes.

## 5. Put file changes in a pull request

The templates are in `<plugin>/baseline/`.

| Finding | Template | Becomes | Adapt |
|---|---|---|---|
| `dependabot-config` | `dependabot.yml` | `.github/dependabot.yml` | Keep an entry for each package ecosystem the repository has a manifest for, plus `github-actions` when it has workflows. Drop the rest. |
| `security-policy` | `SECURITY.md` | `SECURITY.md` | Replace `OWNER/REPO`. The link works once private vulnerability reporting is on, which a public repository gets from `repo-apply security`. For a private repository, ask the user where reports should go instead. |

The release flow's workflows and `RELEASE.md` are listed in
[setting up the release flow](references/release-flow.md), with what to fill
in.

Use `dtk-dev-tools:open-pr` for the changes on a branch from the default
branch. If unavailable, ask the user to install `dtk-dev-tools` before
committing or pushing. Don't merge the pull request.

## 6. Hand over the manual fixes

Give the user each agreed `manual:` fix with its command.

## 7. Audit again and report

Run `repo-audit` again, with the same `--approvals`, and report from its
output, not from memory:

- what now matches
- what is still open, and why: not picked, manual, or waiting for the pull
  request to merge. A file finding stays `false` until then.
- what was not checked

When layer A has no `false` finding left, say what that means for the user.
With one approval, a pull request waits for it, and approving merges it once
its checks pass. With none, a pull request can merge once its checks pass.

To explain why a setting is in the baseline, read
[the baseline](references/baseline.md).
