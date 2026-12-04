# How the bot fits together

Read this to explain the setup, to work out why `github-bot check` reports
something unexpected, or to rotate the key or turn the bot off.

## The pieces

| Piece | Where | What it does |
|---|---|---|
| GitHub App | The user's GitHub account or organization | The bot identity. Read and write on contents, pull requests, issues and workflows; read on checks, statuses and actions. No administration rights. |
| Private key | The key store: the macOS Keychain, account `private-key`, under the service named in the config | The App's key, stored base64-encoded. Only `github-bot` reads it. |
| `config` | `~/.config/solo-developer-toolkit/` | App slug, App ID, the bot's user ID, the key store service and the owners. |
| `bot.gitconfig` | Same folder | The bot's commit identity, plus a credential helper that hands git the bot's token instead of the user's. |
| `current` | Same folder | A link to the installed plugin. The plugin's own folder changes with every update, and this link is refreshed at each session start. |
| `github-bot` | The plugin's `scripts/` | Turns the key into installation tokens, which last an hour, and caches each for 50 minutes. Serves as git's credential helper. |
| `GIT_CONFIG_*` | `env` in Claude Code's `settings.json` | Includes `bot.gitconfig` in Claude Code sessions, only where a remote matches `https://github.com/<owner>/**`. |
| `gh` shim | The plugin's `scripts/shims/`, first on `PATH` in Claude Code sessions | Runs `gh` with the bot's token in a repository that commits as the bot, and untouched everywhere else. |
| Session-start hook | The plugin | In a bot repository, tells the agent to turn on auto-merge after opening a pull request. |

Every decision follows from one check: does a remote match a configured owner?
If so, git commits and authenticates as the bot, and the `gh` shim agrees
because it reads the identity git reports.

## Reading `github-bot check`

| It says | Cause | Fix |
|---|---|---|
| `Commits:` names the user | The session started before `wire` ran, the remote's owner isn't configured, or the remote isn't on github.com | Start a new session. Add the owner with `bot-setup configure --owner` and `wire` again. |
| `Remote: SSH` | The repository was cloned over SSH. It would commit as the bot but push with the user's SSH key, and the user couldn't approve that push | Switch the remote to HTTPS: `git remote set-url origin https://github.com/<owner>/<repo>.git` |
| `Key: missing from the key store` | No key was stored, or the service name in the config differs from the one the key was stored under | Store a key with `bot-setup store-key`. |
| `... isn't installed on <repo>` | The App isn't installed on that account, or not on that repository | The user installs it at `https://github.com/apps/<slug>/installations/new`. |
| `Token: not used here` | Expected in a repository of an owner that isn't configured | Nothing. |

A failed token ends the push or the `gh` call with a `github-bot:` error. It
never falls back to the user's own credentials.

To force a fresh token, delete `$TMPDIR/github-bot-<uid>/`.

## Limits

- **HTTPS remotes only.** The credential helper covers HTTPS.
- **Only the agent's shell is covered.** Buttons in a desktop app that create,
  merge or auto-merge pull requests don't run in that shell and act as the
  user. A pull request the user's account opens can't be approved by the user.
- **A ruleset bypass still applies.** An admin with bypass can merge any pull
  request without approval.
- **macOS only.** The key store is the Keychain.

## Rotate the key

1. The user generates a new private key on the App's settings page.
2. Store it: `bot-setup store-key PATH`.
3. The user deletes the downloaded file, and the old key on the settings page.

## Turn the bot off

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" unwire
```

It removes the git includes and the shim line, and leaves the config and the
key in place. Sessions started afterward use the user's own identity. `wire`
turns the bot back on.
