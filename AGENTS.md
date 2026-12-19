# Developer toolkit

Three plugins for Claude Code, Codex and Antigravity, in one marketplace called `developer-toolkit`. `dtk-dev-tools` lets an agent open pull requests and see them through review, `dtk-maintainer-tools` sets up repository rules and cuts releases through a `dev` to `main` release pull request, and `dtk-bot` lets the agent work as a GitHub App bot.

## What lives here

- `plugins/` holds the three plugins. An install reads one plugin's folder, from `main`, so nothing outside that folder reaches its users.
  - `dtk-dev-tools`: open-pr, watch-pr, address-pr-feedback and clean-up-branches. It depends on no other plugin.
  - `dtk-maintainer-tools`: set-up-repo, create-release-pr, verify-release and upgrade-toolkit. It depends on `dtk-dev-tools`.
  - `dtk-bot`: set-up-github-bot, the bot's scripts and the `gh` shim. It depends on both.
- Each plugin has the same layout:
  - `.claude-plugin/plugin.json` is the Claude Code manifest. It holds Claude Code's `SessionStart` hook configuration and the plugins this one depends on.
  - `.codex-plugin/plugin.json` is the Codex manifest. It names `hooks/codex.json`. Codex uses the same `.claude-plugin/marketplace.json` catalog as Claude Code. List prerequisites in the Codex interface because users install them separately.
  - `.antigravity-plugin/plugin.json` is the Antigravity manifest, and `hooks.json` is Antigravity's root hook configuration.
  - `scripts/` holds the bash programs that do the deterministic work. Skills call them.
  - `skills/` holds the skills, each with its own `evals/`.
  - `hooks/session-start` is the session-start hook. It runs the parts the plugin has in `hooks/parts/`, each of which covers one subject (the bot, commit messages, upgrade steps) and doesn't depend on another.
- `plugins/dtk-maintainer-tools/baseline/` holds what a repository is set up from: ruleset JSON, caller workflows and file templates.
- `plugins/dtk-maintainer-tools/upgrades/` holds the upgrade steps: what a repository set up by an earlier release does to adopt a later one.
- `shared/` holds the files that more than one plugin needs: `lib/common.sh`, `lib/github-api.sh`, `hooks/codex.json` and `hooks/session-start`. Each plugin carries a copy, because an install gets only its plugin's folder.
- `actions/` holds the composite GitHub Actions other repositories call. They are a public interface: a change to an input or output is a breaking change.
- `tests/` holds the tests. `scripts/` holds this repository's own development tooling.

## Editing the right files

- `AGENTS.md` is the real file, and `CLAUDE.md` is a symlink to it. Edit `AGENTS.md`.
- Edit a file in `shared/`, then run `scripts/sync-shared.sh` to write its copies into the plugins. Never edit a copy: a test fails while one differs from its original.
- Edit files in this repository only. An installed copy of a plugin (under `~/.claude/plugins/`) and the older `~/.claude/github-bot/` install are different trees.

## Branches and pull requests

Branch from `dev` and open pull requests against it. `main` is the release branch that installs follow.

## Commits

Write each commit's subject as a Conventional Commit: `type: summary`, or `type(scope): summary`. `create-release-pr` picks the next version from them.

- `feat` is something a user can do that they couldn't before: a skill, a script command, an action input.
- `fix` is a bug a user could meet.
- `docs`, `test`, `refactor`, `ci` and `chore` are everything else.
- A `!` before the colon marks a change that breaks an action's interface. [RELEASE.md](RELEASE.md) says what counts.

## Scripts

- Write for bash 3.2, which is what macOS ships. A script in `dtk-dev-tools` depends only on `git`, `gh` and `jq`. One in `dtk-maintainer-tools` may also use `curl`, and one in `dtk-bot` also `openssl`.
- A script reads only files in its own plugin. A script in another plugin is reached through a path that plugin writes, as `pr-policy` reaches `github-bot` through the bot's `current` link.
- A step may use another program, as `bot-setup create-app` uses `python3`, only when the script checks for it first and the skill gives a way to do the step without it.
- A secret never goes on a command line, where every user on the machine can read it. Pass it on stdin or through a pipe.
- Bash turns `set -e` off inside `if`, `&&`, `||` and `$(...)` used as a condition. A function that is called there checks each step that can fail itself.
- Keep platform differences behind small functions, so a Linux backend is one function away.
- A script never prints a token or a private key, and never falls back to the user's own credentials when the bot's fail.
- Write the test first. Tests run the real script through `tests/helpers/sandbox.ts`, which gives it a throwaway `HOME` and stub programs. `gh`, `curl` and `security` fail until a test stubs them, so no test reaches the network or the Keychain.

## Skills

- Use `slow-powers:writing-skills` to write or change a skill. Describe capabilities, not harness tool names.
- Each skill ships `evals/evals.json` and `evals/COVERAGE.md`. A change that shapes behavior needs before and after eval results in the pull request. For a deterministic change, state the reason for skipping them. Label unmeasured work as a draft.
- Eval agents run with permissions bypassed. Name no real repository in an eval prompt: use `acme/widgets`, which doesn't exist. For a measured run, put a `gh` that refuses everything but reads first on the agents' `PATH`.
- In skills and companion files use `"<plugin>/scripts/NAME"`. Define `<plugin>` once near the top as the absolute directory two levels above the skill directory. Substitute the path while keeping the target repository as the working directory. Apply the same rule to templates and upgrade steps. Keep harness environment variables in the integrations.
- A script's output is an interface for the skill that reads it: change the two together.
- A skill names another skill by its full name, such as `dtk-dev-tools:open-pr`. Where a harness has no namespace, use the name after the colon. A skill names a skill of a plugin it doesn't depend on only as one to use where it is installed. Skill names don't repeat across the plugins, because Antigravity gives skills no namespace.

## Releases

[RELEASE.md](RELEASE.md) has the flow. The version lives in each plugin's `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` and `.antigravity-plugin/plugin.json`. The plugins are released together, so all nine carry one version, and only the release workflow (or a hotfix PR) changes them. A change that breaks an action's interface needs a new major version.

## What a change owes existing users

A release reaches the people who already use the toolkit in one of four ways. Decide which one a change takes, and name it in the pull request under "For the release notes".

| A change to | Reaches them | The pull request has |
|---|---|---|
| A skill, a script, a hook, or an action under the same major tag | On its own, with the plugin update or the moving major tag | Nothing more |
| What `bot-setup` writes on the machine | When `bot-setup status` reports the earlier form as not wired | A test that gives `status` the earlier form |
| A repository setting the baseline expects, or the major tag that callers pin | As a `repo-audit` finding with a fix | The finding and its test |
| What a file in `plugins/dtk-maintainer-tools/baseline/` says, a new optional action input, or anything else a repository opts into | Through an upgrade step | A step file in `plugins/dtk-maintainer-tools/upgrades/` |

`repo-audit` checks that a baseline file is there and which action it calls, never what it says. A change to one is invisible without a step.

`tests/baseline.lock.json` holds a hash of every baseline file and every `action.yml`, and `tests/upgrades.test.ts` fails when one changes. Put the new hash there with what covers the change: `upgrade:ID`, `finding:ID`, or `none: REASON` where existing users have nothing to do.

### Upgrade steps

- A step is `plugins/dtk-maintainer-tools/upgrades/NNNN-short-name.md`. Its id is the file name without `.md`. The number orders the steps and does nothing else, so two steps may share one.
- It starts with `title` and `optional`, then has three sections: "Applies to", "Check" and "Do". "Check" says how to tell that the step is already in place, because a repository may meet the same step twice.
- "Applies to" names only lasting facts about how the repository is set up: the files it has and what they call. It gives no command to run. A step that doesn't apply is recorded as reviewed and never sorted again, so a condition that changes on its own, such as how the commits are written, would lose the step for a repository that comes to meet it later.
- A repository that gets such a file later gets it from `set-up-repo`, so what a step brings is also in the baseline or in what that skill offers.
- Where an optional step suits only some repositories, "Do" says which, how to tell, and to say with the offer how the repository compares. The step is offered wherever it applies, and the owner decides.
- A step changes files, through a pull request. It never calls the GitHub API: a setting belongs in `repo-audit`.
- A released step keeps its name and its meaning, because repositories record the ids they have reviewed. A change that replaces a step deletes its file and adds another.
- A repository keeps that record in `.github/developer-toolkit.json`, as `{"upgrades_reviewed": ["ID"]}`. The format is an interface, like an action's inputs.

## Before handing work back

Run `bun run check`. It runs biome, the typecheck, shellcheck, actionlint, the tests, `claude plugin validate` on the marketplace and each plugin (plus `agy plugin validate --strict` on each plugin when `agy` is on `PATH`) and the eval suite validation.

For Codex packaging changes, run `bun run check:codex` with the Codex CLI on `PATH`. It uses a temporary Git mirror and Codex home.

After a change to a GraphQL query in a script, also run `bun run check:graphql`. It checks the queries and mutations that `pr-watch`, `pr-open` and `merge-check` send against the schema GitHub publishes, and fails on a field that GitHub doesn't have or has deprecated. It fetches the schema, so it stays out of `bun run check`. The `GraphQL schema` workflow runs it every month and opens an issue when it fails. A script that sends a query of its own gets a test in `tests/graphql-schema.check.ts`.
