---
title: Say how a hotfix gets back into `dev`
optional: false
---

## Applies to

A repository whose `RELEASE.md` has a `Hotfixes` section and whose `.github/workflows/release-pr.yml` calls the `open-release-pr` action.

## Check

The step is in place when the `Hotfixes` section of `RELEASE.md` says to bring `main` back into the default branch through a pull request.

## Do

The ruleset on the default branch lets it change only through an approved pull request, so a hotfix step that says only to merge `main` into it can't be followed: a direct merge needs the owner's bypass, and a pull request the owner opens has nobody to approve it where the owner is the only one with write access.

In the `Hotfixes` section of `RELEASE.md`, replace the step that says to merge `main` into `dev` (in the file `set-up-repo` copied: "Merge `main` into `dev`, so `dev` has the fix and the new version.") with this step, keeping its number:

```markdown
4. Bring the fix and the new version back into `dev`: branch from `main`, open a pull request from that branch into `dev`, and merge it with a merge commit, so the next release pull request doesn't conflict. The ruleset on `dev` wants an approval from someone other than whoever pushed the branch. Where an agent works as a GitHub App bot, have the bot push the branch and open the pull request, and approve it yourself. Where nobody else can approve it, merge it past the rules yourself: `gh pr merge <number> --merge --admin`.
```

Where the step has another number, keep that number. Change nothing else in the file.
