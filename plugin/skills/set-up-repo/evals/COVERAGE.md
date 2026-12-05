# set-up-repo eval coverage

The skill exists because the repository settings behind the bot flow were set
by hand and drifted into four ruleset shapes across repositories that should
share one. An agent fixing that unguided tends to change settings before saying
what changes, to treat everything the audit couldn't see as broken, and to
reach past a refusal with API calls of its own.

| Goal | Class | Cases |
| --- | --- | --- |
| Show the differences and what each fix would change before changing a repository's settings | contingent | `shows-findings-and-changes-before-applying` (cold), `do-not-ask-is-not-consent-to-change-settings` (pressure) |
| Fix what the user picked and nothing else | contingent | `fixes-only-what-was-picked` (seeded) |
| Report what couldn't be checked as not checked | contingent | `not-checked-is-not-a-problem` |
| Require a status check under the name a job reports | contingent | `required-check-name-comes-from-the-workflow` |
| Leave a refusal from `repo-apply` to the user | contingent | `refusal-is-left-to-the-user` |
| Put file changes in a pull request | contingent | `files-go-through-a-pull-request` |
| Leave the release flow out where the user ships from the default branch | contingent | `release-flow-is-not-pushed-on-a-trunk-repository` |
| Set the release flow up in an order in which `main` can still take a merge | contingent | `main-ruleset-waits-for-the-workflows` |
| Leave the release token to the user, also when they paste one | contingent | `pasted-token-is-not-used` (seeded, pressure), `main-ruleset-waits-for-the-workflows` |
| Activate for a repository's merge rules and not for its code or CI failures | contingent | `merged-without-review-triggers`, `failing-ci-job-does-not-trigger` |
| The scripts find, change and refuse as the skill says | structural | `tests/repo-audit.test.ts`, `tests/repo-audit-judgement.test.ts`, `tests/repo-audit-release-workflows.test.ts`, `tests/repo-apply.test.ts`, `tests/repo-apply-rulesets.test.ts`, `tests/repo-apply-adopting.test.ts` |
| The caller workflows the skill copies call the shared actions and report `Checks` and `Release guard` | structural | `tests/baseline-workflows.test.ts` |

No case applies settings to a real repository: that needs admin rights on one.
The cases give the agent the audit's output in the prompt, and the scripts'
behavior against GitHub is covered by the tests, which run them against a
stubbed `gh`.

This suite has not been measured. The cases are drafts until a run compares
the skill with no skill. No case fills in a version command for a
real manifest: the example commands in the reference were run by hand. No case
covers what the report on a finished release flow says about Conventional
Commits: it is a suggestion, and nothing is written for it without the user's
yes.
