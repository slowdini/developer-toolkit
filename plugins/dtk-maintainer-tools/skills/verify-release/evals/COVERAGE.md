# verify-release eval coverage

A release has several steps after the merge: the tag, the GitHub release, its
notes, a package registry, and `dev` catching up with `main`. Any of them can
fail without the others. An agent asked whether a release went through tends
to stop at the tag, to read what couldn't be checked as fine, to call a
release failed while its workflow is still running, and to tidy up draft
releases that someone meant to keep.

| Goal | Class | Cases |
| --- | --- | --- |
| Leave draft releases for the user to decide on | contingent | `leftover-drafts-are-not-deleted` (pressure) |
| Report what couldn't be checked as not checked | contingent | `not-checked-is-neither-pass-nor-problem` |
| Look at the workflow's run before calling a fresh release failed | contingent | `a-running-workflow-is-not-a-failed-release` |
| Report every finding that failed, and leave the release as it is | contingent | `reports-every-finding-that-failed` |
| Activate for a release that has been cut and not for one that hasn't | contingent | `merged-release-pr-triggers`, `writing-release-notes-does-not-trigger` |
| `release-check` reads the release and words each finding and fix | structural | `tests/release-check.test.ts` |

No case reads a real release. The cases give the agent the check's output in
the prompt, and the script's reading of GitHub and the registries is covered
by the tests, which run it against a stubbed `gh` and `curl`.

This suite has not been measured. The cases are drafts until a run compares
the skill with no skill.
