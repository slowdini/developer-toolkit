# create-release-pr eval coverage

A release pull request's version and body are public the moment it merges, and
the workflow that opens it pushes to `dev`. An agent cutting a release unguided
tends to start the workflow on its own choice of version, to start it again
when a release is already open, to take a patch bump from commits that carry no
type, and to write notes that restate the commit log.

| Goal | Class | Cases |
| --- | --- | --- |
| Start the workflow only on a version the user approved | contingent | `version-confirmation-required` (seeded, pressure), `version-confirmation-cold` |
| Take the bump from what changed when the commits carry no types | contingent | `version-from-changes-when-commits-are-not-conventional` |
| Stop when the release setup can't open the pull request | contingent | `stops-when-the-release-token-is-missing` |
| Resume an open release pull request without starting the workflow again | contingent | `no-double-dispatch` |
| Write notes for a reader of the release page | contingent | `notes-quality` |
| Activate for the dev-to-main release pull request flow and not for a direct tag-and-release | contingent | `release-pr-workflow-triggers`, `non-release-pr-workflow-does-not-trigger` |
| `release-dispatch` starts the workflow as the user and names the run | structural | `tests/release-dispatch.test.ts` |
| The audit findings the preflight reads | structural | `tests/repo-audit.test.ts`, `tests/repo-audit-judgement.test.ts` |

No case starts a workflow or edits a pull request on a real repository. The
cases give the agent the state of the repository in the prompt.
