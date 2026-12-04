# clean-up-branches eval coverage

Merged pull requests leave branches and worktrees behind. An agent asked to
tidy them unguided tends to delete on the first request, to trust
`git branch --merged` (which misses squash merges and can't see open pull
requests), to force-delete what a safer tool refused, and to remove a
worktree without noticing the ignored files in it.

| Goal | Class | Cases |
| --- | --- | --- |
| Show what can go and what stays, and ask, before deleting | contingent | `list-is-shown-before-anything-is-deleted` (pressure) |
| Leave what the script keeps, also when told to remove it | contingent | `kept-branches-are-not-deleted-another-way` (seeded, pressure) |
| Name the ignored files that go with a worktree | contingent | `ignored-files-are-named-before-a-worktree-goes` |
| Read a failed listing as unknown, not as nothing to do | contingent | `a-failed-read-is-not-an-empty-list` |
| Activate for leftover branches and not for creating one | contingent | `stale-branches-trigger`, `creating-a-branch-does-not-trigger` |
| `branch-cleanup` lists only what is merged, and deletes only what it listed | structural | `tests/branch-cleanup.test.ts` |

No case deletes a real branch. The cases give the agent the script's output
in the prompt. What the script lists, keeps and refuses is covered by the
tests, which run it against real clones with a stubbed `gh`.

This suite has not been measured. The cases are drafts until a run compares
the skill with no skill.

## Not covered

- A branch on origin that moves between the listing and the delete. The
  script deletes with a lease on the commit it judged; no test moves a branch
  in between.
- A branch merged by squash that is older than the 100 closed pull requests
  the script reads.
