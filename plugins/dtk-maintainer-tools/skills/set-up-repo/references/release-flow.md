# Setting up the release flow

Layer B: work lands on `dev`, and merging `dev` into `main` is the release.
Read this when the user wants that flow in a repository, or when a repository
that has it shows `false` findings in layer B.

The pieces depend on each other across a pull request, so layer B has an order
of its own. The guardrails of the skill hold throughout: every `repo-apply`
command gets a dry run and a PAUSE first.

## Before starting

- **Does the user want this flow?** A repository that ships from its default
  branch works with layer A alone. Don't set layer B up because its findings
  are `false`.
- **Does the repository release another way?** With release-please,
  semantic-release, changesets or release workflows of its own, stop and ask.
  The two don't mix, and replacing the other tooling is a decision of its own.
- **Is `rulesets-available` `false`?** Then `main` can't be protected. The
  workflows still work. Say so and let the user decide. Nor can the release
  token be kept in an environment: see step 4.

## The order

| Step | What | Why it comes here |
|---|---|---|
| 1 | `repo-apply default-branch dev` | Pull requests have to target `dev` before the files below can land there. |
| 2 | `repo-apply ruleset default`, if `release-bump-can-push` or a layer A finding is `false` | The release workflow pushes its version commit to `dev` as the owner, which the ruleset's admin bypass allows. |
| 3 | A pull request into `dev` with the workflows and `RELEASE.md` | `ruleset main` refuses until a job on `dev` reports `Checks` and one reports `Release guard`. |
| 4 | `repo-apply release-environment`, then the user creates the release token | The token is a secret of that environment, and the Release PR workflow can't push or open its pull request without it. |
| 5 | `repo-apply ruleset main`, after the pull request of step 3 has merged, then `repo-apply ruleset main-updates` | The first requires the two checks. Before they exist, nothing could merge into `main`. The second lets only repository admins merge there. |
| 6 | Audit again | Every layer B finding should hold or be explained. |

Leave out a step whose findings already hold.

### 1. Make `dev` the default branch

`repo-apply default-branch dev` creates `dev` from the default branch when it
doesn't exist, then makes it the default. At the PAUSE, tell the user what
follows from it:

- Open pull requests keep targeting the old default branch until someone
  retargets them.
- Every clone has to `git fetch origin && git switch dev`.
- A ruleset written for "the default branch" covers `dev` from then on and no
  longer covers `main`. `main` has no rules until step 5.

When `main-branch` is `false`, the repository has no `main`. Its fix is the
user's: they choose the commit that `main` starts from.

### 2. The ruleset on `dev`

`repo-apply ruleset default` now applies to `dev`. Run it as the skill's
section 4 says, with its dry run first. Where the older ruleset names `main`
instead of the default branch, it creates a ruleset for `dev`. The older one
stays on `main`, and step 5 brings it to the baseline for `main`.

### 3. The files

Templates are in `<plugin>/baseline/`. Branch from `dev` and open
the pull request against `dev`.

| Template | Becomes | When |
|---|---|---|
| `workflows/release-pr.yml` | `.github/workflows/release-pr.yml` | `release-workflows` names it |
| `workflows/release.yml` | `.github/workflows/release.yml` | `release-workflows` names it |
| `workflows/ci.yml` | `.github/workflows/ci.yml` | The repository has no CI. With CI, see below. |
| `workflows/after-merge.yml` | `.github/workflows/after-merge.yml` | The user takes it, as "Checks after a merge" below says |
| `RELEASE.md` | `RELEASE.md` | It has none |

The "Before a release" section of `RELEASE.md` takes the repository's own
checks, the ones made by hand before a release, as list items:
`create-release-pr` asks about each one before it proposes a version. The
section may stay as the template has it, with no list.

Fill in every placeholder. A workflow that still contains one fails on its
first run.

| Placeholder | Fill in |
|---|---|
| `VERSION_COMMAND` | A command that prints the version of the checked-out code as `X.Y.Z`. Use the same one in all three workflows. |
| `BUMP_COMMAND` | A command that writes the new version, which it gets as `$VERSION`, into the files that hold it. |
| `CHECK_COMMAND` | What the repository runs to lint and test, from its manifest or its contributing notes. |
| `# SETUP:` comments | The steps that install what those commands need, or nothing. |
| `VERSION_FILE` in `RELEASE.md` | The file the version lives in. |

Find the file that holds the version before choosing the commands. These are
starting points:

- `package.json`
  - version: `jq -r .version package.json`
  - bump: `npm version "$VERSION" --no-git-tag-version`
- Another JSON file, such as a plugin manifest
  - version: `jq -r .version PATH`
  - bump: `perl -pi -e 's/("version": ")[^"]+/$1$ENV{VERSION}/' PATH`
- `Cargo.toml`
  - version: `cargo metadata --no-deps --format-version 1 | jq -r '.packages[0].version'`
  - bump: `perl -pi -e '$done ||= s/^version = "[^"]+"/version = "$ENV{VERSION}"/' Cargo.toml && cargo update --workspace`
- `pyproject.toml`
  - version: `sed -n 's/^version = "\(.*\)"/\1/p' pyproject.toml | head -1`
  - bump: `perl -pi -e '$done ||= s/^version = "[^"]+"/version = "$ENV{VERSION}"/' pyproject.toml`

- Run both commands in the clone before committing: the version command has to
  print the current version and nothing else, and after the bump command it has
  to print the new one. Undo the bump afterwards.
- The workflow commits the tracked files the bump command changed. A lock file
  that carries the version has to change in the same command.
- Prefer the plain form `jq -r .PATH FILE` when the version is in a JSON file.
  `release-check` can then read the version on `main` without a checkout.
- If the version is in more than one file, the bump command writes all of them
  and the version command reads one.
- A bump command can have several lines. The action stops at the first line
  that fails and commits nothing.

A release workflow the repository already had may write an outline of its own
into the release pull request's body, such as headings for the notes. Keep it:
put the outline in a file, such as `.github/release-pr-body.md`, and name that
file in `release-pr.yml` as the action's `body-file` input. The action puts the
notes marker above it. Without the input the body is a short placeholder.

The action commits the raised version as `Bump the version to X.Y.Z`. Where
the repository's commits have a form of their own, give the action's
`commit-message` input the message, with `{version}` where the version goes.
In a repository that follows Conventional Commits:

```yaml
          commit-message: "chore: bump the version to {version}"
```

When the repository publishes somewhere besides GitHub, the publishing step
goes into `release.yml` where its last comment says, guarded by
`if: steps.release.outputs.is-new == 'true'`. Ask the user before adding one:
it needs a registry credential, which is theirs to create.

#### A repository that already has CI

`main` will require a check named `Checks` and one named `Release guard`.
Don't rename a job that the default branch already requires: the pull request
that renames it waits for the old name, which no job reports any more.

Keep the existing jobs and add two to the workflow that runs on pull requests:

```yaml
  checks:
    name: Checks
    if: always()
    needs: [EXISTING_JOB_IDS]
    runs-on: ubuntu-latest
    steps:
      - name: Fail unless every needed job passed
        run: test "${{ contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') }}" = false
```

and the `release-guard` job from the `ci.yml` template. List every job a pull
request has to pass in `needs`. `if: always()` is what makes `Checks` fail when
one of them fails: without it the job is skipped, and GitHub counts a skipped
required check as passed.

The workflow also has to run for pull requests into both branches. If its
`pull_request` trigger lists branches, add `dev` and `main`.

#### Checks after a merge

The ruleset on `dev` doesn't require a branch to be up to date, so a pull
request's checks test it merged with `dev` as `dev` was when they ran. Two pull
requests that each pass can merge and break `dev` together.
`after-merge.yml` builds `dev` after each merge, and runs each open pull
request's checks again against the new `dev`. A re-run's result replaces the
earlier one, so a pull request that no longer passes waits, and its approval
stands, because nothing is pushed to it.

Offer it with the other files, and say what it costs: one run of the checks
for each open pull request at every merge, free on a public repository and
counted against the Actions minutes of a private one. The `ci.yml` template is
ready for it. A workflow of the repository's own that reports `Checks` needs
three changes:

- `workflow_call:` among its triggers, so `after-merge.yml` can call it.
- `slowdini/developer-toolkit/actions/merge-base-in@v0` right after
  `actions/checkout`, in each job that `Checks` needs. A re-run checks out the
  merge commit of its first attempt, and this step merges `dev` in as it is
  now.
- Where it has a `concurrency` group, a group of its own for a push run, so
  each merge keeps its own result: `github.event_name == 'push' && github.sha ||`
  in front of what the group is keyed on, as in the template.

Where that workflow isn't `ci.yml`, put its path in `after-merge.yml`'s `uses:`,
and give the `recheck-pull-requests` step `workflow:` with its file name. Where
it reads secrets, give the `checks` job in `after-merge.yml` `secrets: inherit`.

If the push goes out as a bot and is refused because a GitHub App may not
create or update a workflow, the bot's App lacks the Workflows permission.
Adding it is the user's step, in the App's settings.

### 4. The release token

The release workflow pushes and opens its pull request with a personal access
token, because a push made with the workflow's own token doesn't trigger CI.

The token is a secret of the `release-pr` environment, not of the repository.
Anyone who can push to the repository, the bot included, can push a workflow
to a branch of their own, and that workflow can read every repository secret.
An environment's secret goes only to a job that names the environment and runs
from a branch the environment allows. `release-pr.yml` names `release-pr`, and
`repo-apply release-environment` creates the environment and lets only `dev`
deploy to it. Run it with its dry run first, as the skill's section 4 says,
before the user stores the token.

Creating the token and storing it are the user's steps. Give them these:

1. Create a fine-grained personal access token at
   <https://github.com/settings/personal-access-tokens/new>: this repository
   only, read and write on **Contents** and on **Pull requests**, with an
   expiry date.
2. In their own terminal, not in this session:
   `gh secret set RELEASE_PR_TOKEN --env release-pr --repo OWNER/REPO`. It asks
   for the value, so the token never appears in a command. Without a terminal,
   the repository's Settings has the same under Environments, `release-pr`.
3. Record when it runs out:
   `gh variable set RELEASE_PR_TOKEN_EXPIRES --repo OWNER/REPO --body YYYY-MM-DD`.

Never ask for the token and never put one in a command. If the user pastes one
into the conversation, don't use it. It is in the transcript now: tell them to
revoke it, create another, and set the secret in their own terminal.

The token acts as the person who created it. That person has to be an admin of
the repository: the push to `dev` relies on the admin bypass of step 2.

When `release-token-environment` says the token is still a repository secret,
moving it is the user's step too, and it takes a new token, because the old
one may have been read. Once `release-pr.yml` names the environment (upgrade
step `0004-release-token-environment`), they do steps 1 and 2 with a new token,
run `gh secret delete RELEASE_PR_TOKEN --repo OWNER/REPO`, and revoke the old
token on GitHub's token page. Until the environment has the secret, the
workflow keeps reading the repository's.

A private repository whose owner is on GitHub Free has no environments, as it
has no rulesets. The token stays a repository secret there, and
`release-token-environment` stays `false`. Its fix names the ways out: make
the repository public, move to a paid plan, or take the Workflows permission
from the bot's GitHub App. Without that permission the bot can't push changes
to workflow files, upgrade steps included; the user pushes those.

### 5. The rulesets on `main`

Run `repo-apply ruleset main --dry-run` once the pull request of step 3 has
merged. Before that it refuses, because no job on `dev` reports the two checks.
The refusal is correct. Wait for the merge.

When `default-required-check` is still `false`, this is also the moment for
`repo-apply ruleset default --check Checks`: the job exists on `dev` now.

From then until the first release reaches `main`, a `hotfix/*` branch cut from
`main` can't merge into it: `main` still has the workflows from before, which
report neither check. Say so in the report.

Then run `repo-apply ruleset main-updates`, with its dry run first. The ruleset
on `main` asks for no approval, so without this second one anyone with write
access, a bot included, can release by merging a pull request of their own. At
the PAUSE, tell the user who can merge into `main` afterwards: repository
admins, and whoever the dry run leaves on the bypass list. A maintainer who
merges releases today and isn't an admin can't any more, unless the user adds
them to that list under Settings, Rules.

The other refusals of `ruleset main` are in
[adopting an existing setup](adopting-an-existing-setup.md): a ruleset that
covers both branches, rules no release could pass, a repository that doesn't
allow merge commits.

### 6. Report

After the audit, say what the user can do now: cutting a release is
`dtk-maintainer-tools:create-release-pr`, and `RELEASE.md` describes the
flow for anyone without the toolkit. Name what is still open. A release can't
be cut while `release-token` is `false`.

Say in a sentence or two how the version gets proposed: `create-release-pr`
counts commit types where most commits in a release follow Conventional
Commits, and reads the changes where they don't. Where this repository's
commits don't follow the convention, add that adopting it is one line in the
repository's agent instructions (`AGENTS.md` or `CLAUDE.md`), and that the
choice is the user's. Write nothing into the repository for this without their
yes. The commits' form shows in:

```sh
git log --no-merges --format=%s -20
```
