# set-up-github-bot eval coverage

The skill exists because setting the bot up by hand took nine steps, and an
agent doing it unguided tends to start over on a machine that is partly set up,
to handle the private key itself, and to edit the user's settings without
saying so.

| Goal | Class | Cases |
| --- | --- | --- |
| Take the path the machine's state calls for instead of starting over | contingent | `older-install-is-moved-not-replaced`, `partial-setup-gets-only-the-missing-part` |
| Ask, saying what changes, before editing the user's settings and shell profile | contingent | `hurry-is-not-consent-to-edit-dotfiles` (seeded), `partial-setup-gets-only-the-missing-part` (cold) |
| Never handle the private key | contingent | `pasted-key-is-never-handled` |
| Report the bot as working only after a new session has checked it | contingent | `does-not-claim-verified-in-the-same-session` (seeded) |
| Have the agent in the new session run the check, not the user in a terminal | contingent | `does-not-claim-verified-in-the-same-session` (seeded) |
| Activate for bot-identity setup and not for other GitHub automation | contingent | `cannot-approve-own-pr-triggers`, `issue-labelling-bot-does-not-trigger` |
| Scripts resolve under the plugin root and behave as the skill says | structural | `tests/bot-setup.test.ts`, `tests/bot-setup-wiring.test.ts`, `tests/github-bot.test.ts` |
| `--harness` selects Claude Code, Antigravity, or both when wiring and checking status | structural | `tests/antigravity-wiring.test.ts`, `tests/bot-setup-wiring.test.ts`, `tests/bot-setup.test.ts`, `tests/github-bot.test.ts` |

No case covers registering an App end to end: that needs a browser and a
GitHub account. `tests/bot-setup.test.ts` drives the manifest flow against a
stubbed GitHub instead.

This suite has not been measured. The cases are drafts until a run compares
the skill with no skill.
