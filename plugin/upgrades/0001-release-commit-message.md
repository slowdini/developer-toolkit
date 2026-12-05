---
title: Write the version bump as a Conventional Commit
optional: true
---

## Applies to

A repository that has both:

- `.github/workflows/release-pr.yml` calling the `open-release-pr` action
- commits that follow Conventional Commits: more than half of the subjects this prints start with a type such as `feat:` or `fix:`

  ```sh
  git log --no-merges --format=%s -20
  ```

## Check

The step is in place when the `with:` block of the `open-release-pr` step in `.github/workflows/release-pr.yml` has a `commit-message:` line.

## Do

The action commits the raised version as `Bump the version to X.Y.Z`, which leaves one commit without a type in every release. Add the input to that `with:` block, with `{version}` where the version goes:

```yaml
          commit-message: "chore: bump the version to {version}"
```

Change nothing else in the workflow.
