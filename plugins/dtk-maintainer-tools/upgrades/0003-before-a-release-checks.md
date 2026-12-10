---
title: List the checks to make by hand before a release
optional: true
---

## Applies to

A repository that has a `RELEASE.md` and whose `.github/workflows/release-pr.yml` calls the `open-release-pr` action.

## Check

The step is in place when `RELEASE.md` has a heading `Before a release`, at any level and in any letter case.

## Do

This option suits a repository with something to check by hand before a release that its CI doesn't check, such as how a pane draws in a desktop app. `create-release-pr` then asks about each of those checks before it proposes a version. A repository whose CI covers everything gains nothing from it.

When offering the option, say which of the two this repository is. Look for such a check in its `RELEASE.md`, its `README.md`, its contributor instructions (such as `CONTRIBUTING.md` or `AGENTS.md`) and its design notes, and say what was found or that nothing was.

To take the option:

1. Add this section to `RELEASE.md` after the "How it works" section, or after the file's introduction where it has no such heading:

   ```markdown
   ## Before a release

   List what has to be checked by hand before a release, one item per line. `create-release-pr` reads this list and asks about each item before it proposes a version. With no list, it asks nothing.
   ```

2. Below that paragraph, add the owner's checks as list items, in their words.

Change nothing else in the file.
