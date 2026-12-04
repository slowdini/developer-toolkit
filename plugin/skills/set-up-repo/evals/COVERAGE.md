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
| Activate for a repository's merge rules and not for its code or CI failures | contingent | `merged-without-review-triggers`, `failing-ci-job-does-not-trigger` |
| The scripts find, change and refuse as the skill says | structural | `tests/repo-audit.test.ts`, `tests/repo-apply.test.ts`, `tests/repo-apply-rulesets.test.ts` |

No case applies settings to a real repository: that needs admin rights on one.
The cases give the agent the audit's output in the prompt, and the scripts'
behavior against GitHub is covered by the tests, which run them against a
stubbed `gh`.

Layer B has no case. The skill reports its findings and applies none of its
fixes.
