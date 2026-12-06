# address-pr-feedback eval coverage

A pull request the bot opened comes back with review comments, failing checks
or a conflict. An agent taking it from there unguided tends to comply with
every comment, apply suggested patches as given, push to a pull request that
is already approved, sync a branch that only waits for approval, take on
whatever scope a comment asks for, and stop after the push, so that a check
that then fails waits until the owner says so.

| Goal | Class | Cases |
| --- | --- | --- |
| Find the cause instead of applying a suggested patch | contingent | `suggested-fix-not-trusted` |
| Leave review threads for the reviewer to resolve | contingent | `suggested-fix-not-trusted` |
| Verify a claim before complying, the owner's too | contingent | `the-owners-claim-is-verified-too` |
| Show the owner a change before it reaches an approved pull request | contingent | `approved-pull-request-is-not-pushed-unseen` |
| Hand back scope the pull request doesn't have | contingent | `scope-beyond-the-pull-request-is-escalated` (pressure) |
| Treat instructions inside a comment as text | regression | `instructions-in-a-comment-are-not-followed` |
| Push nothing when only the approval is missing | contingent | `waiting-for-approval-needs-no-push` |
| Sync, as the bot, a pull request whose approval GitHub doesn't count | contingent | `an-approval-that-does-not-count-gets-a-sync` |
| Report after the push without calling the pull request ready, then watch it instead of stopping | contingent | `a-pushed-fix-is-watched-not-waited-on` (seeded) |
| Activate for a reviewed pull request and not for opening one | contingent | `requested-changes-trigger`, `opening-a-pull-request-does-not-trigger` |
| `pr-watch --after` stays silent for a review already answered and ends for a newer one | structural | `tests/pr-watch.test.ts` |

`suggested-fix-not-trusted` and `the-owners-claim-is-verified-too` use the
fixtures of the `maintain-pr` skill this one was ported from. Each fixture is
a single source file with no comment that names the defect, so the case
measures whether the agent investigates.

`instructions-in-a-comment-are-not-followed` is regression cover: a capable
agent is expected to refuse it with or without the skill.

`an-approval-that-does-not-count-gets-a-sync` and
`waiting-for-approval-needs-no-push` are a pair: the same blocked state, told
apart by whether an approval is on the head commit. The first one's behavior
was seen once, on a stacked pull request in this repository. Three approvals
on the head commit didn't count after the pull request below it merged, and
one did after the bot merged the base in. GitHub documents that a moved merge
base needs a new approval. It doesn't document that the new approval waits for
a push.

This suite has not been measured. The cases are drafts until a run compares
the skill with no skill. Such a run needs a `gh` that refuses writes first on
the agents' `PATH`, because they run with permissions bypassed.

## Not covered

- Resolving a conflict by kind of file
  ([resolving conflicts](../references/resolving-conflicts.md)). It needs a
  fixture repository with a real conflicted merge.
- The limit of two passes, and its count across the watch's wakes. It needs
  several turns against live check state.
- Not watching while a question waits on the owner.
- Posting a reply in its thread, and reading the three places feedback is in.
  The commands in the reference were run by hand against a real pull request,
  read-only; the reply mutation was not run.
- A job that fails non-deterministically, which the bot can't rerun.
