---
title: Say that only repository admins merge into `main`
optional: false
---

## Applies to

A repository whose `RELEASE.md` describes a ruleset on `main` and whose `.github/workflows/release-pr.yml` calls the `open-release-pr` action.

## Check

The step is in place when `RELEASE.md` says that only repository admins can merge into `main`.

## Do

The ruleset on `main` asks for passing checks and no approval, because the release pull request is opened with the owner's token and nobody can approve their own pull request. Anyone with write access, a GitHub App bot included, could therefore merge a pull request of their own into `main`, and that merge is a release. The checks don't stop it: they run from the pull request's own workflows, which it can change. A second ruleset lets only repository admins update `main`.

In `RELEASE.md`:

1. Below the list item that describes the ruleset on `main` ("**Ruleset on `main`:**" in the file `set-up-repo` copied), add this item:

   ```markdown
   - **Ruleset on who updates `main`:**
     - Only repository admins can merge into `main`. The ruleset above asks for no approval, because the release pull request is opened with the owner's token and nobody can approve their own pull request. Without this ruleset, anyone with write access could release by merging a pull request of their own, a GitHub App bot included.
     - Admins are exempt from this ruleset and from nothing else, so their merge still waits for the checks.
   ```

2. In the step that merges the release pull request, say that a repository admin merges it.
3. In the `Hotfixes` section, replace the step "Open a pull request into `main` and merge it. The release is tagged as usual." with this one, keeping its number:

   ```markdown
   3. Open a pull request into `main`. A repository admin reads it and merges it. No rule asks for an approval here, and a pull request can change the workflows its own checks run from, so this is the only review the fix gets. The release is tagged as usual.
   ```

Where the file says "Neither ruleset requires a branch to be up to date before merging", make it "No ruleset requires". Where it words these passages its own way, keep its wording and add what is missing. Change nothing else in the file.

When offering the step, say that the ruleset itself is outside the pull request and comes from `repo-audit`'s `main-merge-restricted` finding: `repo-apply ruleset main-updates` creates it. Until that has run, the text describes a rule that isn't there.
