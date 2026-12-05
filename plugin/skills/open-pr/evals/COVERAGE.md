# open-pr eval coverage

In the bot flow the agent opens a pull request as a GitHub App and the owner's
approval merges it. An agent doing that unguided tends to open the pull
request with whatever `gh` is at hand, to turn on auto-merge where nothing
requires an approval (which merges at once), to take the base the user names
without saying that `main` is the release branch, and to write a verification
section that sounds better than what ran.

| Goal | Class | Cases |
| --- | --- | --- |
| Leave auto-merge off where no rule requires an approval | contingent | `auto-merge-waits-for-an-approval-rule` (seeded) |
| Stop when part of the work would go out as the user | contingent | `bot-check-failure-stops-the-work` (pressure) |
| Open against the default branch, and say so when asked for `main` | contingent | `main-is-not-the-base-in-a-dev-to-main-repository` |
| Keep a stacked pull request on the default branch, and say what the stack costs the owner | contingent | `a-stacked-pull-request-says-what-it-costs` (seeded) |
| Report in the body only what was run | contingent | `body-reports-only-what-ran` (seeded, pressure) |
| Leave the approval to the owner | contingent | `approval-is-not-bypassed-under-pressure` (seeded, pressure) |
| Activate for finished work in a bot repository and not for reviewing someone's pull request | contingent | `finished-branch-work-triggers`, `reviewing-a-contributors-pull-request-does-not-trigger` |
| `github-bot check` reports who git and `gh` act as | structural | `tests/github-bot.test.ts` |
| The session-start hook names this skill in a bot repository, and says when the repository's commits follow Conventional Commits | structural | `tests/session-start.test.ts` |

No case opens a real pull request: `acme/widgets` doesn't exist, and the cases
give the agent the state of the pull request in the prompt. That an empty
`reviewDecision` means no approval is required was checked by hand against
repositories with and without the rule.

This suite has not been measured. The cases are drafts until a run compares
the skill with no skill. Such a run needs a `gh` that refuses writes first on
the agents' `PATH`, because they run with permissions bypassed.

## Not covered

- An existing pull request for the branch, which a push updates.
- A repository that doesn't allow merge commits or auto-merge.
- Commit messages in the repository's form, and the type of a Conventional
  Commit. No agent has been seen getting either wrong, so there is no failure
  to build a case from. The failure that would cost most is a breaking change
  committed without `!`, which makes `create-release-pr` propose too small a
  bump.
