# The baseline

What each finding checks and why it is there. The finding ids are the ones
`repo-audit` prints.

## Layer A: pull requests into the default branch

GitHub doesn't let a pull request's author approve it. Where a bot opens pull
requests, the owner's approval is the gate. Where teammates review each other,
a teammate's is. These settings make that approval the only step.

Where nobody approves, `repo-audit --approvals 0` leaves the approval out: a
rule that asks for one would leave only an admin's bypass to merge with. Pull
requests still have to pass their checks.

| Finding | Why |
|---|---|
| `rulesets-available` | Everything below is a ruleset. |
| `classic-protection` | The older protection applies on top of rulesets and can block merges in ways the audit can't see. |
| `default-ruleset`, `default-protected` | The default branch can't be deleted or force-pushed. |
| `default-approval` | A pull request waits for one approval. Without it, auto-merge merges on green. With `--approvals 0`, it checks the opposite: that no approval is required that nobody would give. |
| `default-last-push-approval` | A push after the approval needs a new approval, so nothing merges that the reviewer hasn't seen. It doesn't apply with `--approvals 0`. |
| `default-required-check` | The approval can't merge code whose CI fails. |
| `default-not-strict` | Where a branch must be up to date, a pull request needs a push whenever another one merges first, and each push needs a new approval. |
| `auto-merge` | A bot sets auto-merge when it opens a pull request, so approving is the only click. It doesn't apply with `--approvals 0`. |
| `delete-branch-on-merge` | Merged branches don't pile up. |

Without the up-to-date rule, a pull request's checks test it merged with the
default branch as the branch was when they ran, and nothing runs them again
when it moves. Two pull requests that each pass can merge and break it
together. In the release flow, `after-merge.yml` covers that without a rule.
It builds `dev` after each merge, as `After merge / Checks`, and re-runs each
open pull request's checks against the new `dev`, so one that no longer passes
waits. A merge in the seconds before the re-runs start can still break `dev`.
The "After merge" run of each merge shows which one did. Open a pull request
that fixes `dev`, or revert that merge. Once it merges, the re-runs clear the
pull requests that were waiting.

Repository admins can bypass the default branch's ruleset. The release workflow
pushes its version commit to `dev` with the owner's token, and the bypass is
what lets it. A bot is not an admin, so it can't push there. An agent that
acts as the user is an admin where the user is one, and could push past every
rule. What stops it is the toolkit's rule never to push to the default
branch.

The bypass skips the required checks too, not only the approval. A pull
request that nobody but its author can approve, such as one opened as the
owner where nobody else has write access, merges only through it.
`dtk-dev-tools:address-pr-feedback` then checks with `merge-check` that
everything else is met before it hands the owner the command, and never runs
the command itself.

## Layer B: releases through a `dev` to `main` pull request

Work lands on `dev`. Merging `dev` into `main` is the release.

| Finding | Why |
|---|---|
| `default-branch-dev`, `main-branch` | Pull requests target `dev` by default, and `main` holds only releases. |
| `main-ruleset`, `main-protected` | `main` changes only through a pull request. |
| `main-merge-commits-only` | A squash or rebase gives `main` commits that `dev` doesn't have, and the next release pull request conflicts. A linear history rule on `main`, or a repository that doesn't allow merge commits, leaves a release no way to merge. |
| `main-required-checks` | `Checks` runs the tests. `Release guard` fails a pull request whose version isn't newer than the last release. |
| `main-not-strict` | Requiring `dev` to be up to date with `main` forces a merge back after every release. |
| `main-no-bypass` | A release can't skip its checks. |
| `main-merge-restricted` | A merge into `main` is a release, so only repository admins can make one. Without this, anyone with write access can merge a pull request of their own there, a bot included. |
| `release-bump-can-push` | The release workflow pushes its version commit to `dev` as the owner. |
| `release-workflows`, `shared-actions` | The release logic lives in the toolkit's actions, so a fix reaches every repository. `release-pr.yml` is known by its name, which `create-release-pr` starts it by. The workflow that publishes is the one that calls `publish-release`, under any file name. Where none does, `release.yml` counts as the repository's own. |
| `check-names` | A required check that no job reports stays pending, and nothing merges. A check tied to another service isn't judged. |
| `release-token`, `release-token-expiry` | The release workflow needs the owner's token, because a push made with the default workflow token doesn't trigger CI. GitHub doesn't show when a secret's token runs out, so a variable records it. |
| `release-token-environment` | The release token gets past the rules on `dev`. Any workflow pushed to any branch can read a repository secret, also one the bot pushes, so the token is a secret of the `release-pr` environment, which only `dev` may deploy to. A private repository needs a paid plan for environments. |
| `unused-secrets` | A secret nothing uses is a credential with no purpose. |

A release pull request needs no approval on `main`. The owner opens it, through
the workflow, and can't approve their own pull request. Its content was
approved when it merged into `dev`.

What guards `main` instead is who may merge. The checks can't do it alone: they
run from the pull request's own workflows, so a pull request can change what
`Checks` and `Release guard` do. They catch mistakes, and the admin who merges
decides.

The rule is in a ruleset of its own because a bypass covers a whole ruleset.
Admins are exempt from the one that says who may update `main`, and nobody may
bypass the one that has the checks. The bypass mode is `exempt`, which leaves an
admin the usual merge button. With `always`, every release asks the admin to
merge past the rules. The audit accepts both.

## Layer C: security

| Finding | Why |
|---|---|
| `dependabot-config` | Dependencies and actions get update pull requests, grouped and monthly. |
| `dependabot-alerts`, `security-updates` | Known vulnerabilities in dependencies are reported and get a fix pull request. |
| `secret-scanning`, `push-protection` | A pushed credential is caught, and stopped before it lands. |
| `private-vulnerability-reporting`, `security-policy` | Someone who finds a hole has a private way to report it, and a file that says how. |
| `workflow-token-read-only` | A workflow gets write access only where it asks for it. No workflow can create or approve a pull request with the default token: one that could approve would let a pull request approve itself. |
| `immutable-releases` | A published release's tag can't be moved, and its name can't be used again once the release is deleted, so `@vX.Y.Z` never points at other code. Without it, anyone who can push, a bot included, can move the tag to code nobody reviewed. Files can't be added to a release once it is published, so a workflow that uploads them to a release after `publish-release` stops working. |
