---
title: Keep the release token where only the default branch can read it
optional: false
---

## Applies to

A repository whose `.github/workflows/release-pr.yml` calls the `open-release-pr` action.

## Check

The step is in place when the job that calls `open-release-pr` in `.github/workflows/release-pr.yml` has the line `environment: release-pr`.

## Do

`RELEASE_PR_TOKEN` is a personal access token of a repository admin, and the Release PR workflow pushes the version commit with it past the rules on the default branch. As a repository secret it can be read by any workflow that someone with write access pushes to any branch, also one the bot pushes, since its GitHub App may change workflow files. GitHub gives an environment's secrets only to a job that names the environment and runs from a branch the environment allows.

Add these lines to the job that calls `open-release-pr`, between its `runs-on:` line and its `steps:` line:

```yaml
    # The token is a secret of this environment, which only the default branch may
    # deploy to, so a workflow pushed to any other branch can't read it.
    environment: release-pr
```

Change nothing else in the workflow. Releases keep working: until the environment holds a secret of that name, the job reads the repository's.

Where the repository's `RELEASE.md` describes the `RELEASE_PR_TOKEN` secret, add that it is a secret of the `release-pr` environment, which only the default branch may deploy to.

When offering the step, say that the rest is outside the pull request and comes from `repo-audit`'s `release-token-environment` finding: `repo-apply release-environment` limits the environment to the default branch, and then the user stores a new token in it, deletes the repository secret and revokes the old token. On a private repository whose owner's plan has no environments, make the change all the same; the finding there says what else keeps the token from a pushed workflow.
