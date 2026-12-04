# Solo developer toolkit

A Claude Code plugin that lets an agent open pull requests as a GitHub App bot, cuts releases through a `dev` to `main` release pull request, and sets up the repository rules both need.

## What lives here

- `plugin/` is the plugin. The marketplace installs only this folder, from `main`, so nothing outside it reaches users.
  - `plugin/scripts/` holds the bash programs that do the deterministic work. Skills call them.
  - `plugin/skills/` holds the skills, each with its own `evals/`.
  - `plugin/hooks/` holds the SessionStart hook.
  - `plugin/baseline/` holds what a repository is set up from: ruleset JSON, caller workflows and file templates.
- `actions/` holds the composite GitHub Actions other repositories call. They are a public interface: a change to an input or output is a breaking change.
- `tests/` holds the tests. `scripts/` holds this repository's own development tooling.

## Editing the right files

- `AGENTS.md` is the real file, and `CLAUDE.md` is a symlink to it. Edit `AGENTS.md`.
- Edit files in this repository only. An installed copy of the plugin (under `~/.claude/plugins/`) and the older `~/.claude/github-bot/` install are different trees.

## Branches and pull requests

Branch from `dev` and open pull requests against it. `main` is the release branch that installs follow.

## Scripts

- Write for bash 3.2, which is what macOS ships. Depend only on `git`, `gh`, `jq`, `openssl` and `curl`.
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
- A skill names a script as `"${CLAUDE_PLUGIN_ROOT}/scripts/NAME"`. A script's output is an interface for the skill that reads it: change the two together.

## Releases

[RELEASE.md](RELEASE.md) has the flow. The version is in `plugin/.claude-plugin/plugin.json`, and only the release workflow changes it. A change that breaks an action's interface needs a new major version. A change to `plugin/baseline/` shows as a difference in every repository's next audit, so it goes into the release notes.

## Before handing work back

Run `bun run check`. It runs biome, the typecheck, shellcheck, actionlint, the tests, `claude plugin validate` and the eval suite validation.
