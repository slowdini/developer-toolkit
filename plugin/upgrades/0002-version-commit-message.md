---
title: Write the version bump as a Conventional Commit
optional: true
---

## Applies to

A repository whose `.github/workflows/release-pr.yml` calls the `open-release-pr` action.

## Check

The step is in place when the `with:` block of the `open-release-pr` step in `.github/workflows/release-pr.yml` has a `commit-message:` line.

## Do

This option suits a repository whose commits follow Conventional Commits. The action commits the raised version as `Bump the version to X.Y.Z`, which leaves one commit without a type in every release there. Where the commits follow no such convention, that message already fits.

When offering the option, say which of the two this repository is. Its commits follow the convention when more than half of the subjects this prints start with a type such as `feat:` or `fix:`:

```sh
git log --no-merges --format=%s -20
```

To take the option, add the input to the `with:` block of the `open-release-pr` step, with `{version}` where the version goes:

```yaml
          commit-message: "chore: bump the version to {version}"
```

Change nothing else in the workflow.
