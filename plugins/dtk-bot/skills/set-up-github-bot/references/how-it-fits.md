# How the bot fits together

Read this before wiring a harness, to explain the setup, to work out why `github-bot check` reports
something unexpected, or to rotate the key or turn the bot off.

## Wiring by harness

Use the config folder `bot-setup status` reports. The examples below use
the default. Wiring saves a `*.dtk-backup-<time>` copy of each existing
user file it changes. It leaves the user's own Git identity and login in
place. To undo it, use `unwire` for the same harness.

- **Claude Code (`claude`)** adds one Git include per owner to the `env`
  block in `~/.claude/settings.json` and a `gh` function to `~/.zshrc` or
  `~/.bashrc`. Normal terminals pass through to the user's `gh`.
- **Antigravity (`antigravity`)** writes `antigravity.env` in the config
  folder. A line in `~/.zshenv` loads it when `ANTIGRAVITY_AGENT` is set.
  See the sandbox limits below.
- **Local Codex (`codex`)** writes `codex.env` in the config folder. Guarded
  lines in `~/.zshenv` and `~/.zlogin` load it in command shells with
  `CODEX_THREAD_ID`. The second restores the shim after macOS reorders
  `PATH` in a login shell.
  It appends the Git includes after any inherited settings and puts the
  `gh` shim first on `PATH`. Use macOS zsh. If `ZDOTDIR` is set, both
  zsh integrations use the startup files there.

Use `--harness all` for all three. Only Claude Code and Antigravity accept
`--profile FILE` for a single custom profile. The shell must load that file. Start a fresh session in
each enabled harness. In Codex, review and trust the plugin's session-start
hook before testing. It refreshes the `current` link after updates.

## The pieces

| Piece | Where | What it does |
|---|---|---|
| GitHub App | The user's GitHub account or organization | The bot identity. Read and write on contents, pull requests, issues and workflows; read on checks, statuses and actions. No administration rights. |
| Private key | The key store: the macOS Keychain, account `private-key`, under the service named in the config | The App's key, stored base64-encoded. Only `github-bot` reads it, and it never appears on a command line. |
| `config` | `~/.config/developer-toolkit/` | App slug, App ID, the bot's user ID, the key store service and the owners. |
| `bot.gitconfig` | Same folder | The bot's commit identity, plus a credential helper that hands git the bot's token instead of the user's. |
| `current` | Same folder | A link to the installed plugin. The plugin's own folder changes with every update, and this link is refreshed at each session start. |
| `github-bot` | The plugin's `scripts/` | Turns the key into installation tokens, which last an hour, and caches each for 50 minutes. Serves as git's credential helper. |
| `GIT_CONFIG_*` | `env` in Claude Code's `settings.json` | Includes `bot.gitconfig` in Claude Code sessions, only where a remote matches `https://github.com/<owner>/**`. |
| `codex.env` | `~/.config/developer-toolkit/` | Adds owner-specific Git includes and the `gh` shim in Codex command shells. |
| `antigravity.env` | `~/.config/developer-toolkit/` | Exports `GIT_CONFIG_*` and prepends `scripts/shims/` to `PATH` for Antigravity sessions. |
| `gh` function | One line in `~/.zshrc` / `~/.bashrc` | Runs the `gh` shim in Claude Code sessions. Claude Code copies profile functions into each session's shell and takes `PATH` from its own process. |
| Antigravity hook | One line in `~/.zshenv` | Sources `antigravity.env` when `ANTIGRAVITY_AGENT` is set in non-interactive `zsh` shells. |
| `gh` shim | The plugin's `scripts/shims/` | Runs `gh` with the bot's token in a repository that commits as the bot, and untouched everywhere else. |
| Session-start hook | The plugin | In a bot repository, tells the agent that `open-pr` opens pull requests and `address-pr-feedback` acts on what comes back, and not to merge. |

Every decision follows from one check: does a remote match a configured owner?
If so, git commits and authenticates as the bot, and the `gh` shim agrees
because it reads the identity git reports.

## Reading `github-bot check`

| It says | Cause | Fix |
|---|---|---|
| `Commits:` names the user, and `Wiring:` says this shell isn't an agent session | The check ran in the user's own terminal, where the bot is off on purpose | Nothing to fix. The agent runs the check, in a session. |
| `Commits:` names the user, and `Wiring:` says the session doesn't include the bot's git config | The remote is right, but the session started before `wire` ran | Start a new session. If that changes nothing, run `bot-setup wire --harness NAME` for the selected harness. |
| `Commits:` names the user, and a `Remote:` line follows | The remote isn't a plain `https://github.com/<owner>/` URL. It is an SSH URL, carries a user name, or spells the owner with different capitals, and git matches the URL letter for letter | Run the `git remote set-url` command that line gives. |
| `Commits:` names the user, and neither line follows | The remote's owner isn't configured | Add the owner with `bot-setup configure --owner` and `wire` again. |
| `gh:` says this shell runs `<path>` without the bot's wrapper | The session's shell has no `gh` function or shim on `PATH`. Git pushes as the bot while `gh` opens pull requests as the user | Run `bot-setup wire --harness NAME` for the selected harness and start a new session. `wire` also replaces the line an earlier version wrote, which changed `PATH` and never reached a Claude Code session. If it stays, the shell profile fails before it reaches that line, or defines `gh` as an alias. |
| `Key: missing from the key store` | No key was stored, or the service name in the config differs from the one the key was stored under | Store a key with `bot-setup store-key`. |
| `... isn't installed on <repo>` | The App isn't installed on that account, or not on that repository | The user installs it at `https://github.com/apps/<slug>/installations/new`. |
| `Token: not used here` | Expected in a repository of an owner that isn't configured | Nothing. |

In Codex, a shell snapshot or sandbox may skip startup files or block
Keychain access. Verify `git config user.email` and `command -v gh` in
the same shell that will push. Expect the configured bot and
`CONFIG_DIR/current/scripts/shims/gh`. Check for aliases, a different
`PATH`, a second push URL, a stale `current` link or blocked file access.
If any check fails, stop. Report the missing access or incorrect wiring
and repeat the check in a fresh session after repair. Never switch to the
owner's credentials, a desktop button or a connected account.

A failed token ends the push or the `gh` call with a `github-bot:` error. It
never falls back to the user's own credentials: the credential helper tells git
to stop, so git doesn't go on to another helper or to an askpass program.

To force a fresh token, delete `$TMPDIR/github-bot-<uid>/`.

## Limits

- **Plain HTTPS remotes only.** Git uses the bot where a remote starts with
  `https://github.com/<owner>/`, spelled as the owner is configured. A
  repository cloned over SSH commits and pushes as the user.
- **Only the agent's shell is covered.** Buttons in a desktop app that create,
  merge or auto-merge pull requests don't run in that shell and act as the
  user. A pull request the user's account opens can't be approved by the user.
  `dtk-dev-tools:address-pr-feedback` says what to do with one.
- **A ruleset bypass still applies.** An admin with bypass can merge any pull
  request without approval.
- **Antigravity Terminal Sandbox.** With Terminal Sandbox enabled, Seatbelt blocks `~/.zshenv` and `~/.config/developer-toolkit`, so a sandboxed `git commit` can commit under the user's `~/.gitconfig`. Turn Sandbox Mode off for bot projects, grant non-workspace read access to `~/.zshenv` and `~/.config/developer-toolkit`, or run `git commit`, `git push` and `gh` unsandboxed.
- **macOS only.** The key store is the Keychain.
- **RSA keys of 2048 bits.** That is what GitHub generates. A longer key
  doesn't fit through the Keychain's command-line tool, and `store-key` refuses
  it.

## Rotate the key

1. The user generates a new private key on the App's settings page.
2. Store it: `bot-setup store-key PATH`.
3. The user deletes the downloaded file, and the old key on the settings page.

## Turn the bot off

```sh
"<plugin>/scripts/bot-setup" unwire
```

It removes the git includes and shell profile lines for the chosen harness (`--harness claude|antigravity|codex|all`), and leaves the config and the
key in place. Sessions started afterward use the user's own identity. `wire`
turns the bot back on.
