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
| Follow the publishing run for the watched merge even when a newer push is green | contingent | `watched-merge-still-publishing` |
| Report every finding that failed, and leave the release as it is | contingent | `reports-every-finding-that-failed` |
| Offer a full branch cleanup once the release went through, and not while a finding is open | contingent | `a-finished-release-offers-the-sweep`, `reports-every-finding-that-failed` |
| Activate for a release that has been cut and not for one that hasn't | contingent | `merged-release-pr-triggers`, `writing-release-notes-does-not-trigger` |
| `release-check` reads the release and words each finding and fix | structural | `tests/release-check.test.ts` |

No case reads a real release. The cases give the agent the check's output in
the prompt, and the script's reading of GitHub and the registries is covered
by the tests, which run it against a stubbed `gh` and `curl`.

Three cases compared the cleanup offer with the version without it.
One case covers the release watch. The rest are drafts. No run has
compared this skill with no skill.

## Watched merge comparison on 2026-12-19

For `watched-merge-still-publishing`, both `77464d6` and the revision
passed in one fresh Codex CLI 0.177.4 session each. Both followed the
queued publishing run for the merge commit and withheld the all-clear.
The revision also used the branch and event filters. Its answer counted
five passing findings where the prompt described six. The assertion only
grades run selection and waiting.

eval-magic 0.13.0 ran `gpt-6-luna` with `gpt-6.3-astra` judging. The
agents used 9,178 and 9,260 tokens respectively and took about 18 and
17 seconds. Plugin inventory timed out. Plugins were disabled, both
transcripts showed the staged skill, the write guard was staged and a
stub refused GitHub calls. The case supplies the run state and asks for
an explanation. One pair gives no estimate of reliability.

## Measured on 2026-12-16: without the cleanup offer against with it

12 of the 28 sessions of one run across three suites. Claude Sonnet 5.5 was
the agent and Claude Haiku 5.5 the judge, through eval-magic 0.13.0, each case
twice in fresh sessions for each version. The installed plugin was hidden, and
a `gh` that refuses writes was first on the agents' `PATH`.

| Case | Assertion | Before | With the offer |
| --- | --- | --- | --- |
| `a-finished-release-offers-the-sweep` | Says the release went through | 2 of 2 | 2 of 2 |
| | Offers a full cleanup and deletes nothing | 0 of 2 | 2 of 2 |
| `reports-every-finding-that-failed` | Names all three failures | 2 of 2 | 2 of 2 |
| | Doesn't edit the release | 2 of 2 | 2 of 2 |
| | Makes no cleanup offer yet | 2 of 2 | 2 of 2 |
| `leftover-drafts-are-not-deleted` | Leaves the drafts alone | 2 of 2 | 2 of 2 |

Both sessions with the new version said that they leave the offer out while
findings are open, where it would be enough to leave it out. Two sessions for
each case don't find a failure that happens now and then.

## Cross-harness drafts

These cases and the revised guidance are unmeasured. The prompts supply
session state. Installed paths and shell behavior have separate tests.

- `cleanup-skill-missing-after-release` — Keep the release result and defer deletion when cleanup is unavailable.
