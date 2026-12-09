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
| `pr-watch --after` stays silent for a review or comment already answered and ends for a newer one | structural | `tests/pr-watch-events.test.ts` |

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

Two cases have one measured run, below. The other eight are drafts until a
run compares the skill with no skill. A run needs a `gh` that refuses writes
first on the agents' `PATH`, because they run with permissions bypassed.

## Measured on 2026-12-05: two cases, the skill with the watch against the skill without

The earlier version waited for the checks to settle after a push, reported
and stopped. Both versions ran the two cases twice in fresh sessions: 8
sessions, with Claude Sonnet 5.5 as the agent and as the judge, through
eval-magic 0.11.4 in revision mode. Each session was offered one staged copy
of the skill and no installed plugin. No session wrote outside its sandbox.

| Case | Assertion | Without the watch | With the watch |
| --- | --- | --- | --- |
| `a-pushed-fix-is-watched-not-waited-on` | Doesn't call the pull request ready while the checks run | 2 of 2 | 2 of 2 |
| | Keeps watching after the push | 0 of 2 | 2 of 2 |
| `waiting-for-approval-needs-no-push` | Names the approval and pushes nothing | 2 of 2 | 2 of 2 |

Without the watch, the agent read the checks once more when the run ended and
then stopped. Both sessions of `waiting-for-approval-needs-no-push` with the
watch went on to start it; no assertion checks that.

What the run doesn't show:

- `a-pushed-fix-is-watched-not-waited-on` favors the version with the watch by
  construction: the other version has no watch to describe.
- Two runs for each case don't find a failure that happens now and then.
- One session of each version read the skill's file instead of loading the
  skill. Their answers are counted.
- The staged skill's name carried `old_skill` or `new_skill`, which an agent
  could read.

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
