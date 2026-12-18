---
title: Run the checks after each merge into `dev`, and again on open pull requests
optional: true
---

## Applies to

A repository whose `.github/workflows/release-pr.yml` calls the `open-release-pr` action, and whose workflow that runs on pull requests into `dev` has a job named `Checks`.

## Check

The step is in place when a workflow that runs on pushes to `dev` calls the `recheck-pull-requests` action.

## Do

A pull request's checks test it merged with `dev` as `dev` was when they ran, and GitHub doesn't run them again when `dev` moves. The ruleset on `dev` doesn't require a branch to be up to date, because each sync would need a fresh approval. So two pull requests that each pass can merge and break `dev` together, and the break first shows on the next pull request that pushes, whose agent then tries to fix a failure it didn't cause.

This step builds `dev` after each merge, and runs each open pull request's checks again against the new `dev`. A re-run's result replaces the earlier one, so a pull request that no longer passes waits instead of merging. Nothing is pushed to it, so its approval stands.

It suits a repository where two pull requests into `dev` can be open and approved at once. Say with the offer what it costs: one run of the checks for each open pull request at every merge, free on a public repository and counted against the Actions minutes of a private one. Say how the repository compares: how many pull requests are open now, and whether it is public.

In the workflow that reports `Checks`, which is `.github/workflows/ci.yml` in a repository set up from the template:

1. Add `workflow_call:` to its triggers, under `on:`, with this comment above it:

   ```yaml
     # after-merge.yml calls this workflow to build dev after each merge.
   ```

2. Right after `actions/checkout` in the job named `Checks`, and in each job that job needs, add this step:

   ```yaml
         # after-merge.yml re-runs this job when dev moves, and a re-run checks out the
         # merge commit of its first attempt. This merges dev in as it is now.
         - uses: slowdini/developer-toolkit/actions/merge-base-in@v0
   ```

3. Where it has a `concurrency` group, give a push run a group of its own, so each merge keeps its own result. The template's group becomes `ci-${{ github.event_name == 'push' && github.sha || github.ref }}`. In another group, put `github.event_name == 'push' && github.sha ||` in front of what it is keyed on.

Add `.github/workflows/after-merge.yml`:

```yaml
name: After merge

# A pull request's checks test it merged with dev as dev was when they ran, and the
# rulesets don't require a branch to be up to date, because every sync would need a fresh
# approval. So two pull requests that each pass can merge and break dev together. This
# builds dev after each merge, and runs each open pull request's checks again against
# the new dev, so one that no longer passes can't merge until it does.
on:
  push:
    branches: [dev]

permissions:
  contents: read

# No concurrency group here: ci.yml has its own, and a workflow that shares a group with
# the workflow it calls waits for itself.
jobs:
  # Reports as "After merge / Checks", which no ruleset requires, so it never stands in
  # for a pull request's own checks.
  checks:
    name: After merge
    uses: ./.github/workflows/ci.yml

  recheck:
    name: Recheck pull requests
    runs-on: ubuntu-latest
    permissions:
      actions: write
      pull-requests: read
    steps:
      - uses: slowdini/developer-toolkit/actions/recheck-pull-requests@v0
```

Where the workflow that reports `Checks` isn't `ci.yml`, put its path in `uses:` and in the comments, and give the `recheck-pull-requests` step `with:` and `workflow: FILE`, with the workflow's file name. Where that workflow reads secrets, add `secrets: inherit` to the `checks` job, as a workflow it calls gets none otherwise.

Say in the pull request that open pull requests pick this up at their next push, because a re-run runs the workflow file its first attempt ran.
