# Solo developer toolkit

A plugin for Claude Code and Antigravity for one developer working with an agent on GitHub repositories. The agent opens pull requests as a GitHub App bot, you approve them, and a release is a pull request from `dev` into `main`.

## What it does

- **Bot-authored pull requests.** The agent commits, pushes and opens pull requests as a GitHub App you own, and watches each one until it merges. GitHub doesn't let anyone approve their own pull request, so with the bot as the author you review the agent's work like anyone else's, and your approval merges it.
- **Release pull requests.** Work lands on `dev`. A release is a `dev` to `main` pull request whose body becomes the release notes. Merging it tags the version and publishes the GitHub release.
- **Repository setup.** Rulesets, repository settings, workflows and security settings, applied to a new repository or adapted to what a repository already has. An audit shows where a repository differs before anything changes.
- **Housekeeping.** A check that a release went all the way through, and cleanup of the branches and worktrees that merged pull requests leave behind.

## Requirements

- macOS. The bot's private key is kept in the Keychain.
- `git`, `jq`, `openssl`, `curl`, and `gh` logged in as you (`gh auth login`), with admin rights on the repositories you set up.
- `python3` to register the GitHub App in one step. Without it, the setup skill walks through registering it by hand.
- Rulesets, which GitHub offers on public repositories and on private ones in a paid plan.

## Install

**Claude Code:**

```bash
claude plugin marketplace add slowdini/solo-developer-toolkit
```

```bash
claude plugin install solo-developer-toolkit@solo-developer-toolkit
```

**Antigravity:**

```bash
agy plugin install https://github.com/slowdini/solo-developer-toolkit/tree/main/plugin
```

Installs follow the `main` branch, which only changes with a release.

## Getting started

Each step is a skill. Ask for it in your own words, or name it — as `/solo-developer-toolkit:set-up-github-bot` in Claude Code, or by skill name (`set-up-github-bot`) in Antigravity.

1. **Set up the bot, once per machine.** `set-up-github-bot` registers a GitHub App or adopts one you already have, stores its key, and wires agent sessions (`--harness claude|antigravity|all`) so that git and `gh` act as the bot in your repositories.
2. **Set up each repository.** `set-up-repo` audits the repository and applies what you pick. Nothing changes before you have seen what would. It has three layers, and each can be taken alone:
   - the pull request flow: a required check and, where someone approves pull requests, one required approval and auto-merge
   - the release flow: `dev` as the default branch, the three workflows, rules for `main`
   - security: Dependabot, secret scanning, private vulnerability reporting
3. **Work.** In a repository that commits as the bot, the agent is told at the start of each session which skills handle pull requests there. In any repository, it is told to write Conventional Commits where the recent commits do, and when upgrade steps are pending. [The pull request flow](#the-pull-request-flow) has what happens from there.

## Skills

| Skill | Use it to |
|---|---|
| `set-up-github-bot` | Give the agent a bot identity, from nothing or from an existing GitHub App |
| `set-up-repo` | Audit a repository's rules and settings, and bring them to the baseline |
| `open-pr` | Open a pull request as the bot, watch it until it merges, and leave merging to your approval |
| `address-pr-feedback` | Answer review comments, fix failing checks and resolve conflicts on a pull request the bot opened |
| `create-release-pr` | Propose the next version, open the release pull request and write its notes |
| `verify-release` | Confirm that a release was tagged and published, with its notes, everywhere it should be |
| `upgrade-toolkit` | Bring a repository and a machine that were set up with an earlier release up to a later one |
| `clean-up-branches` | Find and delete merged branches and leftover worktrees |

The skills call programs in [`plugin/scripts/`](plugin/scripts), which do the work that has one right answer. Each prints its usage with `--help`.

## Upgrading

**Claude Code:**

```bash
claude plugin update solo-developer-toolkit@solo-developer-toolkit
```

**Antigravity:**

```bash
agy plugin install https://github.com/slowdini/solo-developer-toolkit/tree/main/plugin
```

The update takes effect in a new session. A release reaches a repository in four ways:

- The skills and the scripts arrive with the update. A fix to an action reaches every repository that calls it at the major version tag.
- What the bot's wiring on the machine needs shows in `bot-setup status`.
- A setting the baseline expects shows as a finding in the audit.
- Anything else, such as a changed workflow template or a new option, is an upgrade step: a file in [`plugin/upgrades/`](plugin/upgrades) that says where it applies, how to check for it and what to do.

`upgrade-toolkit` goes through all four in a repository. It makes the changes the steps call for, asks before taking up an option, and opens one pull request. An option is offered wherever the file it changes is there, with a word on whether it suits the repository. That pull request also records the steps it reviewed in `.github/solo-developer-toolkit.json`, so an option you turned down isn't offered again. In a repository with that record, the agent is told at the start of a session when a release has brought steps the record doesn't name.

## The pull request flow

1. You ask for a change. The agent works on a branch from the default branch and runs the project's checks.
2. `open-pr` pushes the branch and opens the pull request as the bot. Where the base branch requires an approval, it also sets auto-merge. It gives you the URL.
3. The agent watches the pull request with [`pr-watch`](plugin/scripts/pr-watch). A failing check or a conflict with the base branch sends it to `address-pr-feedback`, which fixes what it can verify and brings the rest to you as a question in the session.
4. You review the pull request on GitHub:
   - **Approve**, and it merges once its checks pass. That ends the flow.
   - **Comment or request changes**, and the agent reads the feedback, pushes once, answers each thread and watches again.
5. `clean-up-branches` removes the branch and the worktree that the merge leaves behind.

Each part has one owner:

| Part | Whose it is |
|---|---|
| The work, the commits and the push | The agent, as the bot |
| Opening the pull request and setting auto-merge | The agent, as the bot |
| Failing checks and conflicts | The agent. What it can't settle, it asks you in the session. |
| The review, and whether it ends in an approval or in requested changes | You |
| Answering review comments | The agent, in the thread each comment is in |
| Resolving review threads | You |
| Merging | Your approval. The agent never merges and never approves. |
| Rerunning a workflow | You. The bot may not. |

Three things to know about the flow:

- **Each comment reaches the agent as soon as it is posted.** To leave several at once, start a review and submit them together.
- **The watch lasts as long as the session, and two days at most.** After that, ask the agent to pick the pull request up again.
- **A push to an approved pull request waits for you.** The agent shows you the change first, and the pull request needs your approval again afterwards.

## The release flow

1. Pull requests merge into `dev`.
2. `create-release-pr` starts the **Release PR** workflow, which raises the version on `dev` and opens a `dev` to `main` pull request.
3. You replace the placeholder in its body with the release notes and merge it.
4. The **Release** workflow tags the merge commit `vX.Y.Z` and publishes the GitHub release.

The logic is in three GitHub Actions in this repository, so a fix reaches every repository that calls them:

| Action | What it does |
|---|---|
| [`release-guard`](actions/release-guard/action.yml) | Fails a pull request into `main` that doesn't come from `dev` or `hotfix/*`, or doesn't raise the version |
| [`open-release-pr`](actions/open-release-pr/action.yml) | Raises the version and opens the release pull request |
| [`publish-release`](actions/publish-release/action.yml) | Tags the version and publishes the release with the pull request's body as its notes |

A repository calls them at the major version tag:

```yaml
- uses: slowdini/solo-developer-toolkit/actions/publish-release@v0
  with:
    version-command: jq -r .version package.json
```

[`plugin/baseline/workflows/`](plugin/baseline/workflows) has the three workflows a repository is set up from, and [`plugin/baseline/RELEASE.md`](plugin/baseline/RELEASE.md) describes the flow for people who don't use the toolkit.

## Limits

- **The bot is a guardrail, not a sandbox.** Your own `gh` login stays on the machine, and a command that runs without the bot's token acts as you, with your admin rights. The toolkit's scripts do that on purpose to read and change repository settings.
- **Only the agent's shell acts as the bot.** A button in a desktop app that opens, merges or auto-merges a pull request acts as you. So does `gh` inside a script the agent runs: the bot's token goes with the `gh` commands the agent types, not with the ones a script makes.
- **HTTPS remotes only.** A repository cloned over SSH commits and pushes as you.
- **The release workflow needs a token you create.** It is a fine-grained personal access token, stored as the `RELEASE_PR_TOKEN` secret. It expires, and the audit warns two weeks before.
- **The bot can't start or rerun a workflow.** `create-release-pr` starts the release workflow as you, and a rerun is yours to do.
- **A stacked pull request costs a round trip.** When a pull request is built on another one's branch and that one merges, GitHub stops counting approvals on the later one until the bot pushes to it again. `address-pr-feedback` does that push. Don't use the Update branch button yourself: the approval has to come from someone other than the last person to push.
- **Evaluation is partial.** `create-release-pr` was measured against the skill it replaces, and `upgrade-toolkit` against no skill. `open-pr` and two cases of `address-pr-feedback` were measured against their versions without the watch, and never against no skill. The other skills' eval suites are drafts. All `eval-magic` behavioral measurements run on Claude Code rather than Antigravity. Each skill's `evals/COVERAGE.md` says what was measured.
- **Antigravity differences.**
  - **Terminal Sandbox:** When Antigravity's Terminal Sandbox is enabled, Seatbelt blocks `~/.zshenv` and `~/.config/solo-developer-toolkit`, so a sandboxed `git commit` falls back to your personal `~/.gitconfig` identity. Turn Sandbox Mode off for bot-managed projects, grant non-workspace read access to `~/.zshenv` and `~/.config/solo-developer-toolkit`, or run `git commit`, `git push` and `gh` unsandboxed.
  - **Shell support:** Antigravity executes non-interactive shells, which `zsh` (macOS default) wires automatically through `~/.zshenv`. `bash` login shells require passing `--profile` to `bot-setup wire --harness antigravity` and configuring `BASH_ENV` manually.
  - **Skill invocation:** Antigravity loads skills by description or bare skill name rather than `/solo-developer-toolkit:<skill>` slash commands.

## Development

```bash
bun install
```

```bash
bun run check
```

`bun run check` needs `shellcheck`, `actionlint`, `claude` and `eval-magic` on your `PATH`, and also runs `agy plugin validate --strict plugin` when `agy` is on `PATH`. Open pull requests against `dev`, the default branch. [AGENTS.md](AGENTS.md) has the conventions and [RELEASE.md](RELEASE.md) has how a release is cut.

## License

[MIT](LICENSE)
