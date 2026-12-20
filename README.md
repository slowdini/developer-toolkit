# Developer toolkit

Plugins for Claude Code, Codex and Antigravity for working with an agent on GitHub repositories. The agent opens pull requests and sees them through review, a repository's rules make each one wait for a review, and a release is a pull request from `dev` into `main`. Optionally, the agent works as a GitHub App bot, so that you review and approve its pull requests like anyone else's.

## The plugins

The toolkit's marketplace, `developer-toolkit`, has three plugins. Each one builds on the one before it.

| Plugin | What it does | What it needs |
|---|---|---|
| `dtk-dev-tools` | Opens pull requests and watches each one until it merges, answering review comments, failing checks and conflicts on the way. Cleans up merged branches. It acts as you, or as the bot where a repository commits as one. | `git`, `jq`, and `gh` signed in |
| `dtk-maintainer-tools` | Sets up a repository's rules and security settings, cuts releases through a release pull request, and brings repositories up to date with later releases of the toolkit. Depends on `dtk-dev-tools`. | Also `curl`, `gh` signed in with admin rights on the repositories you set up, and rulesets, which GitHub offers on public repositories and on private ones in a paid plan |
| `dtk-bot` | Registers a GitHub App you own, or adopts one you have, and wires agent sessions so that git and `gh` act as it in your repositories. Depends on both. | Also macOS, whose Keychain holds the bot's private key, and `openssl`. `python3` registers the App in one step; without it, the setup skill walks through registering it by hand. |

## What it does

- **Pull requests seen through to merge.** The agent opens a pull request, then watches it. A failing check, a conflict with the base branch or a review comment brings it back to the pull request, and it fixes what it can verify and asks you about the rest.
- **Bot-authored pull requests**, with `dtk-bot`. The agent commits, pushes and opens pull requests as a GitHub App you own. GitHub doesn't let anyone approve their own pull request, so with the bot as the author you review the agent's work like anyone else's, and your approval merges it.
- **Release pull requests.** Work lands on `dev`. A release is a `dev` to `main` pull request whose body becomes the release notes. Merging it tags the version and publishes the GitHub release.
- **Repository setup.** Rulesets, repository settings, workflows and security settings, applied to a new repository or adapted to what a repository already has. An audit shows where a repository differs before anything changes.
- **Housekeeping.** A check that a release went all the way through, and cleanup of the branches and worktrees that merged pull requests leave behind.

## Install

**Claude Code:** add the marketplace, then install the plugins you want. A plugin brings the plugins it depends on, so `dtk-bot` installs all three.

```bash
claude plugin marketplace add slowdini/developer-toolkit
```

```bash
claude plugin install dtk-dev-tools@developer-toolkit
```

**Codex desktop and CLI** share the Git marketplace when they use the same Codex home. Run these commands in a terminal with the Codex CLI installed. Install the plugins in order and stop after the last one you want. Codex leaves prerequisites to you.

```bash
codex plugin marketplace add slowdini/developer-toolkit --ref main
codex plugin add dtk-dev-tools@developer-toolkit
codex plugin add dtk-maintainer-tools@developer-toolkit
codex plugin add dtk-bot@developer-toolkit
```

Use `codex plugin list --marketplace developer-toolkit` to check the installation. Review the [session-start hooks](https://developers.openai.com/codex/hooks#review-and-trust-hooks) in `/hooks` in the CLI and trust the ones you want to run. Until trusted, a hook provides no session guidance and the bot hook cannot refresh the link to its scripts. Start a new session after installing. Restart the desktop app if it still shows the old plugin list.

If you use the bot with **Approve for me**, see [how to authorize auto-merge](#codex-and-approve-for-me).

**Antigravity:** install each plugin from its folder. Antigravity doesn't install a plugin's dependencies, so install `dtk-dev-tools` with `dtk-maintainer-tools`, and both with `dtk-bot`.

```bash
agy plugin install https://github.com/slowdini/developer-toolkit/tree/main/plugins/dtk-dev-tools
```

```bash
agy plugin install https://github.com/slowdini/developer-toolkit/tree/main/plugins/dtk-maintainer-tools
```

```bash
agy plugin install https://github.com/slowdini/developer-toolkit/tree/main/plugins/dtk-bot
```

Installs follow the `main` branch, which only changes with a release.

## Getting started

Each step is a skill. Ask for it in your own words. You can also use `/dtk-dev-tools:open-pr` in Claude Code, select `dtk-dev-tools:open-pr` with `$` or `/skills` in the Codex CLI or the skill picker in desktop, or name `open-pr` in Antigravity.

1. **Open a pull request.** `open-pr` pushes the branch, opens the pull request and watches it. [The pull request flow](#the-pull-request-flow) has what happens from there.
2. **Set up each repository**, with `dtk-maintainer-tools`. `set-up-repo` audits the repository and applies what you pick. Nothing changes before you have seen what would. It has three layers, and each can be taken alone:
   - the pull request flow: a required check and, where someone approves pull requests, one required approval and auto-merge
   - the release flow: `dev` as the default branch, the three workflows, rules for `main`, and an environment for the release token
   - security: Dependabot, secret scanning, private vulnerability reporting, immutable releases
3. **Set up the bot, once per machine**, with `dtk-bot`. `set-up-github-bot` registers a GitHub App or adopts one you already have, stores its key, and wires agent sessions (`--harness claude|antigravity|codex|all`) so that git and `gh` act as the bot in your repositories.

At the start of each session, each plugin tells the agent what holds in the repository it works in. `dtk-dev-tools` says to write Conventional Commits where the recent commits do. `dtk-maintainer-tools` says when upgrade steps are pending. `dtk-bot`, in a repository that commits as the bot, names the skills that handle pull requests there.

## Skills

| Skill | Plugin | Use it to |
|---|---|---|
| `open-pr` | `dtk-dev-tools` | Open a pull request, watch it until it merges, and leave merging to its review |
| `watch-pr` | `dtk-dev-tools` | Watch an open pull request, with the harness's own monitor or with `pr-watch`, and pick the watch up again after it ended |
| `address-pr-feedback` | `dtk-dev-tools` | Answer review comments, fix failing checks and resolve conflicts on a pull request you or the bot opened |
| `clean-up-branches` | `dtk-dev-tools` | Find and delete merged branches and leftover worktrees, all of them or the ones one pull request left behind |
| `set-up-repo` | `dtk-maintainer-tools` | Audit a repository's rules and settings, and bring them to the baseline |
| `create-release-pr` | `dtk-maintainer-tools` | Propose the next version, open the release pull request, write its notes and watch for your merge |
| `verify-release` | `dtk-maintainer-tools` | Confirm that a release was tagged and published, with its notes, everywhere it should be |
| `upgrade-toolkit` | `dtk-maintainer-tools` | Bring a repository and a machine that were set up with an earlier release up to a later one |
| `set-up-github-bot` | `dtk-bot` | Give the agent a bot identity, from nothing or from an existing GitHub App |

The skills call programs in each plugin's `scripts/` folder, which do the work that has one right answer. Each prints its usage with `--help`.

## Upgrading

The three plugins are released together. Update each one you have installed.

**Claude Code:**

```bash
claude plugin update dtk-dev-tools@developer-toolkit
```

**Codex** refreshes the Git marketplace and installed plugins together.

```bash
codex plugin marketplace upgrade developer-toolkit
```

Review any changed hooks in `/hooks`. Recheck bot wiring in a fresh session after an update.

**Antigravity:** install each plugin again from its folder, as in [Install](#install).

The update takes effect in a new session. A release reaches a repository in four ways:

- The skills and the scripts arrive with the update. A fix to an action reaches every repository that calls it at the major version tag.
- What the bot's wiring on the machine needs shows in `bot-setup status`.
- A setting the baseline expects shows as a finding in the audit.
- Anything else, such as a changed workflow template or a new option, is an upgrade step: a file in [`plugins/dtk-maintainer-tools/upgrades/`](plugins/dtk-maintainer-tools/upgrades) that says where it applies, how to check for it and what to do.

`upgrade-toolkit` goes through all four in a repository. It makes the changes the steps call for, asks before taking up an option, and opens one pull request. An option is offered wherever the file it changes is there, with a word on whether it suits the repository. That pull request also records the steps it reviewed in `.github/developer-toolkit.json`, so an option you turned down isn't offered again. In a repository with that record, the agent is told at the start of a session when a release has brought steps the record doesn't name.

## The pull request flow

1. You ask for a change. The agent works on a branch from the default branch and runs the project's checks.
2. `open-pr` pushes the branch and opens the pull request. It acts as you, or as the bot where the repository commits as one. For a ready bot pull request, [`pr-open`](plugins/dtk-dev-tools/scripts/pr-open) also requests auto-merge on the commit just pushed if the base requires approval. The agent gives you the URL and tells you whether GitHub confirmed the request.
3. `watch-pr` gets the pull request watched, and tells you by what. Where the harness has its own pull request monitor that covers the pull request, as the Claude desktop app's Auto-fix covers one that you opened, the agent offers it. Everywhere else, and always for a pull request the bot opened, [`pr-watch`](plugins/dtk-dev-tools/scripts/pr-watch) watches. Passing checks leave the watch running while you review. If you ask for a notification when checks pass, the agent reports that result and resumes the watch. A failing check, a conflict with the base branch or a review comment sends the agent to `address-pr-feedback`, which fixes what it can verify and brings the rest to you as a question in the session.
4. The pull request is reviewed on GitHub:
   - **An approval** lets GitHub merge once the checks pass if auto-merge is on. Otherwise you merge the pull request.
   - **A comment or requested changes**: the agent reads the feedback, decides each comment, pushes once, answers each thread and watches again.
5. Once it has merged, the agent offers to delete the branch and the worktree that this pull request leaves behind, with `clean-up-branches`. It leaves every other branch out of it. Ask for a full cleanup whenever you want one.

As you, the agent asks before it does more than fix failing checks and conflicts: it shows you the changes it made for comments, and the replies it drafted, before committing, pushing or posting them. A comment from someone without write access to the repository is a question for you before any change. Git config keys in an `agent-pr` section change those defaults, for one repository, for every repository under a folder, or for all of them. `pr-policy --help` lists them. One of them is `agent-pr.watch`: `script` uses `pr-watch` for ordinary pull requests even where the harness has a monitor, and `off` disables watching. Release pull requests have their own [watch](#the-release-flow). Another is `agent-pr.syncBehind`, which says when the agent syncs a branch that fell behind its base: `always` (the default), `approved`, once a person has approved the pull request, or `never`, which leaves the sync to you. Every sync reruns the checks and can dismiss an approval, which is why a repository where each merge leaves every open pull request behind may want `approved`. A third is `agent-pr.worktree`: `true` has the agent make a worktree beside your clone for a pull request's branch that no worktree has, instead of switching your checkout to it. A worktree that already has the branch is always the one it works in.

In the bot flow, each part has one owner:

| Part | Whose it is |
|---|---|
| The work, the commits and the push | The agent, as the bot |
| Opening the pull request and setting auto-merge | The agent, as the bot |
| Failing checks and conflicts | The agent. What it can't settle, it asks you in the session. |
| The review, and whether it ends in an approval or in requested changes | You |
| Answering review comments | The agent, in the thread each comment is in |
| Resolving review threads | You |
| Merging | GitHub after your approval when auto-merge is on. Otherwise you merge. |
| Rerunning a workflow | You. The bot may not. |

Five things to know about the flow:

- **Each comment reaches the agent as soon as it is posted.** To leave several at once, start a review and submit them together.
- **The watch lasts as long as the session, and with `pr-watch` two days at most.** After that, ask the agent to watch the pull request again.
- **A harness's monitor works by its own rules.** Claude desktop's Auto-fix tells the agent to fix and push what it reports without asking, and it reports the checks and accounts you set aside with `agent-pr.quietCheck` and `agent-pr.quietLogin` like any other. It also tells the agent to resolve each thread it answers and to end each reply with a line that says Claude Code addressed it. The agent leaves every thread open and signs no reply. It reads the pull request with `pr-watch --once` each time it is woken, and keeps to your `agent-pr` settings. It tells you both when it offers the monitor.
- **A push to an approved pull request waits for you.** The agent shows you the change first, and the pull request needs your approval again afterwards.
- **A broken base branch is not the pull request's to fix.** Two pull requests that each pass can merge and break `dev` together, and every open pull request's checks then fail with it. `pr-watch` reports such a failure as `base-failed` when a check that a push started on the base's latest commit failed too. The agent compares the two logs. A failure `dev` has too is `dev`'s: the agent tells you which merge broke it, with the run, changes nothing for it in this pull request, and watches with `--ignore base-failed`, which waits while `dev` stays red. A fix for `dev` is a pull request of its own, or a revert of that merge. Where the repository runs every open pull request's checks again after each merge into `dev`, the merge that fixes it clears the waiting pull request without a push. A failure that only shows once the pull request is merged with the newer `dev` is a conflict git didn't see: the agent merges `dev` in, fixes it, and tells you that your approval is needed again.

### Codex and Approve for me

You can keep **Approve for me** on while the agent watches a pull request. Codex [reviews requests for permission](https://learn.chatgpt.com/docs/sandboxing/auto-review) in the context of what you asked. Opening a pull request and asking GitHub to merge it after review are separate decisions.

To opt in for one pull request, include the following in your request. For a standing instruction, put it in the target repository's [`AGENTS.md`](https://learn.chatgpt.com/docs/agent-configuration/agents-md). Substitute your base branch for `dev`.

> When I ask you to open a ready bot pull request against `dev`, I authorize you to request GitHub auto-merge on the commit you pushed if GitHub requires someone else's approval. Keep watching through passing checks and pending review, even if auto-merge stays off.

Codex can still decline. If it permits opening alone, the bot opens the pull request without requesting auto-merge. The agent reports what GitHub shows and follows your watch settings. If auto-merge stays off, you merge after approval and passing checks.

## The release flow

1. Pull requests merge into `dev`. Where the repository has the optional **After merge** workflow, each merge builds `dev` and runs every open pull request's checks again against the new `dev`, so a pull request that no longer passes waits instead of merging.
2. `create-release-pr` first asks about the checks the repository lists under "Before a release" in its `RELEASE.md`, if any. Then it starts the **Release PR** workflow, which raises the version on `dev` and opens a `dev` to `main` pull request.
3. The agent posts the notes you approve and [watches the release pull request](plugins/dtk-maintainer-tools/scripts/release-watch). You merge it with a merge commit when its checks pass. Only a repository admin can merge into `main`.
4. The **Release** workflow tags the merge commit `vX.Y.Z` and publishes the GitHub release.
5. The merge starts verification automatically. `verify-release` checks the publishing run and the release, then offers a full cleanup of the merged branches and leftover worktrees in your clone.

The release watch reads as you, even in a bot session. It waits only for a merge or closure, once a minute for up to two days while the session lasts. With `agent-pr.watch` set to `off`, it reads once. If the watch ends early, ask the agent to resume it or to verify a release that already merged.

The logic is in GitHub Actions in this repository, so a fix reaches every repository that calls them:

| Action | What it does |
|---|---|
| [`release-guard`](actions/release-guard/action.yml) | Fails a pull request into `main` that doesn't come from the repository's own `dev` or `hotfix/*` branches, or doesn't raise the version |
| [`open-release-pr`](actions/open-release-pr/action.yml) | Raises the version and opens the release pull request |
| [`publish-release`](actions/publish-release/action.yml) | Tags the version and publishes the release with the pull request's body as its notes |
| [`recheck-pull-requests`](actions/recheck-pull-requests/action.yml) | Re-runs each open pull request's checks when `dev` moves |
| [`merge-base-in`](actions/merge-base-in/action.yml) | Makes a pull request's checks test it merged with its base as the base is now, also in a re-run |

A repository calls them at the major version tag:

```yaml
- uses: slowdini/developer-toolkit/actions/publish-release@v0
  with:
    version-command: jq -r .version package.json
```

[`plugins/dtk-maintainer-tools/baseline/workflows/`](plugins/dtk-maintainer-tools/baseline/workflows) has the workflows a repository is set up from, and [`plugins/dtk-maintainer-tools/baseline/RELEASE.md`](plugins/dtk-maintainer-tools/baseline/RELEASE.md) describes the flow for people who don't use the toolkit.

## Limits

- **Without the bot, the agent acts as you.** Everything it pushes, opens and posts carries your name, with your rights on the repository. The skills never push to the default branch and never merge, but where you are an admin, GitHub's rules let your account bypass them.
- **The bot is a guardrail, not a sandbox.** Your own `gh` login stays on the machine, and a command that runs without the bot's token acts as you, with your admin rights. The toolkit's scripts do that on purpose to read and change repository settings.
- **Only the agent's shell acts as the bot.** A button in a desktop app that opens, merges or auto-merges a pull request acts as you. Claude desktop's Auto-fix doesn't let the agent turn it on for a pull request the bot opened, so `pr-watch` is that pull request's watch. Scripts that need the owner's rights for administration, release dispatch or private reads explicitly select the owner's login.
- **Every pull request waits for an approval.** GitHub doesn't let you approve a pull request opened as you, and where nobody else with write access can approve it, it merges only past the rules. The agent then offers to carry the work over to the bot, so that you can approve it. Otherwise it checks with [`merge-check`](plugins/dtk-dev-tools/scripts/merge-check) that everything but the approval is met, and gives you the command for an admin merge, which skips every rule of the base branch, its required checks too. It never runs that command itself.
- **The bot needs HTTPS remotes.** A repository cloned over SSH commits and pushes as you.
- **The release workflow needs a token you create.** It is a fine-grained personal access token, stored as the `RELEASE_PR_TOKEN` secret of the `release-pr` environment. It expires, and the audit warns two weeks before.
- **The approval rule stops merges, not workflows.** Nothing reaches the default branch without your approval, but a workflow file pushed to any other branch can run there, and the bot can push one, because its GitHub App may change workflow files. Such a workflow can read every repository secret. That is why the release token is a secret of an environment that only the default branch may deploy to, which `repo-audit` checks. Keep any other secret that only a release needs the same way, in an environment limited to the branch whose workflow reads it. A secret that pull requests need stays readable by anyone who can push. A private repository whose owner is on GitHub Free has no environments, so the release token stays a repository secret there: the audit reports it and names the ways out.
- **What `main` accepts is an admin's decision.** The rules on `main` require **Checks** and **Release guard**, and only repository admins can merge there. Both checks run from the pull request's own workflows, so a pull request can change what they do. They catch mistakes, and whoever merges a hotfix reads its changes to `.github/workflows/` first. A release pull request from `dev` holds only what was approved there.
- **The bot can't start or rerun a workflow.** `create-release-pr` starts the release workflow as you, and a rerun is yours to do.
- **A stacked pull request costs a round trip.** When a pull request is built on another one's branch and that one merges, GitHub stops counting approvals on the later one until the bot pushes to it again. `address-pr-feedback` does that push. Don't use the Update branch button yourself: the approval has to come from someone other than the last person to push.
- **Evaluation is partial.** `create-release-pr` was measured against the skill it replaces, and `upgrade-toolkit` against no skill. `open-pr` and two cases of `address-pr-feedback` were measured against their versions without the watch, and never against no skill. `watch-pr` was measured against no skill, with the desktop app's rule quoted in the prompt and not in a session of the app. Its offer after a merge, two cases of `clean-up-branches` and three of `verify-release` were measured against the versions before that offer. A focused Codex CLI comparison covered the release watch and verification after merge. Each skill's `evals/COVERAGE.md` records the harness, results and remaining gaps.
- **Codex desktop and CLI.**
  - The bot is opt-in on macOS with zsh. Ask `set-up-github-bot` to enable Codex. `bot-setup wire --harness codex` writes `codex.env` in the bot config folder and adds guarded lines to `~/.zshenv` and `~/.zlogin` (under `ZDOTDIR` when set). The second restores the shim after login programs reorder `PATH`. Existing Claude Code or Antigravity wiring stays separate. `--harness all` now selects all three.
  - Start a fresh session in a configured HTTPS clone and have the agent run `github-bot check` through the bot's `current` link. Verify the bot identity, a working token and `gh` through the shim. Repeat in each client. If startup files are skipped, the sandbox blocks Keychain or the shim is missing, stop and [check the wiring](plugins/dtk-bot/skills/set-up-github-bot/references/how-it-fits.md). Desktop buttons and connected accounts can use your personal identity. The toolkit can check its own commands, but cannot enforce identity on arbitrary commands outside the toolkit.
  - Attaching a pull request to a desktop conversation does not establish that it is watched. Without a monitor that can resume the session, `watch-pr` uses `pr-watch`. Where the shell cannot wake the agent, it waits for a bounded time and reports when the watch ends.
- **Antigravity differences.**
  - **Terminal Sandbox:** When Antigravity's Terminal Sandbox is enabled, Seatbelt blocks `~/.zshenv` and `~/.config/developer-toolkit`, so a sandboxed `git commit` falls back to your personal `~/.gitconfig` identity. Turn Sandbox Mode off for bot-managed projects, grant non-workspace read access to `~/.zshenv` and `~/.config/developer-toolkit`, or run `git commit`, `git push` and `gh` unsandboxed.
  - **Shell support:** Antigravity executes non-interactive shells, which `zsh` (macOS default) wires automatically through `~/.zshenv`. `bash` login shells require passing `--profile` to `bot-setup wire --harness antigravity` and configuring `BASH_ENV` manually.
  - **Skill invocation:** Antigravity loads skills by description or bare skill name rather than `/dtk-dev-tools:<skill>` slash commands.
  - **Dependencies:** Antigravity doesn't install the plugins a plugin depends on. Install them yourself, as in [Install](#install).

## Development

```bash
bun install
```

```bash
bun run check
```

`bun run check` needs `shellcheck`, `actionlint`, `claude` and `eval-magic` on your `PATH`, and also runs `agy plugin validate --strict` on each plugin when `agy` is on `PATH`. Open pull requests against `dev`, the default branch. [AGENTS.md](AGENTS.md) has the conventions and [RELEASE.md](RELEASE.md) has how a release is cut.

With the Codex CLI on `PATH`, `bun run check:codex` installs and upgrades the plugins from a local Git mirror in a disposable home. It checks skill discovery without sending a model request.

## License

[MIT](LICENSE)
