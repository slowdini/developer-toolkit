---
name: set-up-github-bot
description: Use when the user wants an agent's commits, pushes and pull requests to come from a GitHub App bot instead of their own account — setting the bot up for the first time, adding another owner's repositories, moving an older ~/.claude/github-bot install over, or finding out why pull requests still open under the user's own name.
---

# Set up the GitHub bot

GitHub won't let a pull request's author approve it. When a GitHub App the user
owns is the author, the user can review and approve the agent's pull requests
like anyone else's.

This skill sets that up on the user's machine. `bot-setup` and `github-bot` in
`${CLAUDE_PLUGIN_ROOT}/scripts/` do the work; run them by that full path.
Where `CLAUDE_PLUGIN_ROOT` isn't set in the shell, set it to this plugin's
root folder (two folders above this `SKILL.md`) for every command and
reference in this skill.

**PAUSE** means ask the stated question and end the turn. Wait for the user's
answer before continuing.

## Guardrails

- Never read, print or copy the App's private key. A key reaches the key store
  through `bot-setup`, which takes the key _file's path_. If the user pastes a
  key into the conversation, tell them it is exposed and must be replaced with
  a new one from the App's settings page.
- PAUSE before each change outside the plugin's own config folder: registering
  an App, changing the harness's settings or shell profile, and removing any
  part of an older install. Say exactly what will change. A request to hurry is
  not an answer to that question.
- The user installs the App on their account themselves. Give them the link.
- Change nothing in a repository. A repository's rules are a separate job.

## Checklist

Copy these items into the task tracker before starting:

- [ ] Read the state with `bot-setup status`
- [ ] Choose the path the state calls for, and only that path
- [ ] Get the App, its key and the config in place
- [ ] Wire agent sessions to the bot
- [ ] Have the result verified in a new session

## 1. Read the state

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" status
```

Take the **first** row that matches. A machine that is partly set up gets the
missing part, never a fresh start.

| `status` says | Do |
|---|---|
| `missing_tools` is not empty | Name the missing programs and stop. |
| `configured` and `key_stored` are true, `wiring.owners_missing` is empty, `wiring.profile` is set | Nothing to set up. Go to section 4. |
| `configured` is true | Do only what is missing: a key (section 2, "The App exists"), wiring (section 3). |
| `legacy.found` is true | Move the older install over (section 2, "An older install"). Don't register another App. |
| nothing is set up | PAUSE: ask whether the user already has a GitHub App for this. Then section 2. |

## 2. Get the App, its key and the config in place

### No App yet

1. PAUSE: propose a name, such as `<github-login>-claude`, and ask whether the
   App belongs to the user's account or to an organization. The name becomes
   the bot's login, `<name>[bot]`. Say what happens next: a browser tab opens,
   GitHub shows the App's name and permissions, and the user confirms there.
2. Run it, allowing ten minutes, since it waits for the user in the browser:

   ```sh
   "${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" create-app --name NAME
   ```

   Add `--org ORG` for an organization's App, and `--owner NAME` for each
   account whose repositories the bot works in when that isn't the App's owner.
   The key goes from GitHub straight into the key store.
3. If it fails or `python3` is missing, read
   [registering the App by hand](references/manual-registration.md).
4. PAUSE: give the user the install link the command printed, and ask them to
   say when the App is installed.

### The App exists

1. PAUSE: ask for the App's slug and App ID, both on its settings page, and the
   owners whose repositories it works in. If the key isn't stored yet, ask the
   user to generate a private key on that page and give you the downloaded
   file's path.
2. Write the config, then store the key:

   ```sh
   "${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" configure --slug SLUG --app-id ID --owner OWNER
   "${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" store-key PATH
   ```
3. Tell the user to delete the downloaded file.

To add an owner later, run `configure --owner OWNER` alone, have the user
install the App on that account, and wire again.

### An older install

1. Show what would change:

   ```sh
   "${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" migrate --dry-run
   ```
2. PAUSE with that output, then run `migrate` without `--dry-run`. It wires the
   sessions too, so skip section 3.
3. It leaves two things for later and names them: the bot rule in
   `~/.claude/CLAUDE.md` and the older folder. Remove either only after
   section 4 succeeds, and only when the user says to.

## 3. Wire agent sessions to the bot

PAUSE first, saying what `wire` changes for the harness (`wiring.harness` in
`status`, or pass `--harness claude|antigravity|all`):

- **Claude Code (`claude`):** adds one git include per owner to `env` in
  `~/.claude/settings.json`, and appends one line to the shell profile
  (`~/.zshrc` or `~/.bashrc`) that defines a `gh` function. The user's own
  terminal passes every call straight to `gh`.
- **Antigravity (`antigravity`):** writes `$SDT_CONFIG_DIR/antigravity.env`
  with the git includes and `PATH` shim, and appends one line guarded by
  `ANTIGRAVITY_AGENT` to `~/.zshenv` (requires `zsh` unless `--profile FILE`
  is given).
- Keeps a backup of each user file it changes (`*.sdt-backup-<time>`). The
  user's git identity and `gh` login stay as they are.

```sh
"${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" wire
```

Pass `--harness all` to wire both harnesses, or `--profile FILE` for a custom
shell profile when wiring a single harness.

For Antigravity when Terminal Sandbox is on, tell the user to turn Sandbox Mode
off for bot-managed projects or grant non-workspace read access to `~/.zshenv`
and `~/.config/solo-developer-toolkit` (and the plugin folder) — otherwise run
`git commit`, `git push` and `gh` unsandboxed so local commits don't use the
user's personal identity.

## 4. Verify in a new session

Settings and the shell profile load when a session starts, so the session that
ran `wire` can't show the result. Don't report the bot as working from here.

The agent runs the check, not the user. The bot acts only in the agent's
shell, so in the user's own terminal the check rightly reports that it isn't
active. Tell the user to start a new session in that harness in a repository
that belongs to a configured owner and has an HTTPS remote, and to give the
agent there this request. Present it as a message for that agent, not as a
command for the user to run:

```text
Run ~/.config/solo-developer-toolkit/current/scripts/github-bot check and show me the output.
```

It works when `Commits:` names the bot, `Token:` says `ok` and `gh:` says
`through the shim`. For any other output, or to explain the pieces, rotate the
key or turn the bot off, read
[how the bot fits together](references/how-it-fits.md).

Each repository still needs its own rules before the user's approval can merge
the bot's pull requests. Say so when you report the result, and that
`solo-developer-toolkit:set-up-repo` sets them up.
