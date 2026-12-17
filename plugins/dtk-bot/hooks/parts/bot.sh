# shellcheck shell=bash
# The session-start hook's part for the bot. The hook sources this file.

# bot_context HARNESS CWD PLUGIN_ROOT
#
# Once the bot is set up, points <config dir>/current at the plugin that is running:
# bot.gitconfig and the shell profile reach the scripts through that link, and the
# plugin's own folder changes with every update. Then, in a repository that commits as
# the bot, prints which skills handle pull requests there. Prints nothing anywhere else.
bot_context() {
  local harness=$1 cwd=$2 plugin_root=$3 config_dir email bot context
  config_dir=${DTK_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/developer-toolkit}
  [ -f "$config_dir/config" ] || return 0

  if [ "$harness" = codex ] && [ ! -f "$config_dir/codex.env" ]; then
    grep -qF '# developer-toolkit-codex' "${ZDOTDIR:-$HOME}/.zshenv" "${ZDOTDIR:-$HOME}/.zlogin" 2>/dev/null || return 0
  fi

  if [ -n "$plugin_root" ] && [ -d "$plugin_root" ] \
    && [ "$(readlink "$config_dir/current" 2>/dev/null)" != "$plugin_root" ]; then
    ln -sfn "$plugin_root" "$config_dir/current" 2>/dev/null
  fi

  # The hook may run outside the agent's shell. It can identify an opted-in
  # owner but cannot establish which identity a later command will use.
  if [ "$harness" = codex ]; then
    local remote owner owners
    remote=$(git -C "$cwd" remote get-url origin 2>/dev/null) || return 0
    owners=$(sed -n 's/^OWNERS="\([A-Za-z0-9 -]*\)"$/\1/p' "$config_dir/config")
    for owner in $owners; do
      case $remote in
        "https://github.com/$owner/"*)
          printf '%s' "This repository expects the GitHub App bot. Before committing, pushing or posting, verify git, credentials and gh in the command shell with github-bot check via pr-policy. Stop if any check fails. Use dtk-dev-tools:open-pr, dtk-dev-tools:watch-pr and dtk-dev-tools:address-pr-feedback. Never merge or use personal GitHub controls or connectors."
          break ;;
      esac
    done
    return 0
  fi

  if [ "$harness" = antigravity ] && [ -f "$config_dir/antigravity.env" ] \
    && [ -f "${ZDOTDIR:-$HOME}/.zshenv" ] \
    && grep -qF "# developer-toolkit-antigravity" "${ZDOTDIR:-$HOME}/.zshenv" 2>/dev/null; then
    # shellcheck source=/dev/null
    . "$config_dir/antigravity.env" 2>/dev/null || true
  fi

  email=$(git -C "$cwd" config user.email 2>/dev/null)
  [[ $email == *'[bot]@users.noreply.github.com' ]] || return 0
  bot=$(git -C "$cwd" config user.name 2>/dev/null)
  # The name goes into JSON, so keep only what a bot login can contain.
  bot=$(printf '%s' "$bot" | tr -cd 'A-Za-z0-9_.[]-')
  [ -n "$bot" ] || bot="a GitHub App bot"

  context="This repository commits as $bot. In this shell, commits, pushes and \`gh\` calls go out as the bot, so leave git identity and tokens alone. Use the \`dtk-dev-tools:open-pr\` skill to open a pull request, \`dtk-dev-tools:address-pr-feedback\` to act on review comments or failing checks, and \`dtk-dev-tools:watch-pr\` to watch one. Never merge a pull request yourself: the owner's approval merges it. Don't use the desktop app's own pull request, merge or auto-merge controls: they act as the owner, who then can't approve it."
  if [ "$harness" = antigravity ]; then
    context="$context Where Antigravity's terminal sandbox is on, run \`git commit\`, \`git push\` and \`gh\` unsandboxed unless \`git config user.email\` already ends in \`[bot]@users.noreply.github.com\`."
  fi
  printf '%s' "$context"
}
