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
  config_dir=${SDT_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/solo-developer-toolkit}
  [ -f "$config_dir/config" ] || return 0

  if [ -n "$plugin_root" ] && [ -d "$plugin_root" ] \
    && [ "$(readlink "$config_dir/current" 2>/dev/null)" != "$plugin_root" ]; then
    ln -sfn "$plugin_root" "$config_dir/current" 2>/dev/null
  fi

  if [ "$harness" = antigravity ] && [ -f "$config_dir/antigravity.env" ] \
    && [ -f "${ZDOTDIR:-$HOME}/.zshenv" ] \
    && grep -qF "# solo-developer-toolkit-antigravity" "${ZDOTDIR:-$HOME}/.zshenv" 2>/dev/null; then
    # shellcheck source=/dev/null
    . "$config_dir/antigravity.env" 2>/dev/null || true
  fi

  email=$(git -C "$cwd" config user.email 2>/dev/null)
  [[ $email == *'[bot]@users.noreply.github.com' ]] || return 0
  bot=$(git -C "$cwd" config user.name 2>/dev/null)
  # The name goes into JSON, so keep only what a bot login can contain.
  bot=$(printf '%s' "$bot" | tr -cd 'A-Za-z0-9_.[]-')
  [ -n "$bot" ] || bot="a GitHub App bot"

  context="This repository commits as $bot. In this shell, commits, pushes and \`gh\` calls go out as the bot, so leave git identity and tokens alone. To open a pull request, use the \`solo-developer-toolkit:open-pr\` skill. To act on review comments or failing checks on one, use \`solo-developer-toolkit:address-pr-feedback\`. Never merge a pull request yourself: the owner's approval merges it. Don't use the desktop app's own pull request, merge or auto-merge controls: they act as the owner, who then can't approve the pull request."
  if [ "$harness" = antigravity ]; then
    context="$context Where Antigravity's terminal sandbox is on, run \`git commit\`, \`git push\` and \`gh\` unsandboxed unless \`git config user.email\` already ends in \`[bot]@users.noreply.github.com\`."
  fi
  printf '%s' "$context"
}
