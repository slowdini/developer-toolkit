# shellcheck shell=bash
# Sourced by bot-setup. Codex can set its own numbered Git settings before
# starting the shell. Only the shell knows where our entries can start.

CODEX_MARKER="# developer-toolkit-codex"
CODEX_ENV="$DTK_CONFIG_DIR/codex.env"

codex_profile_line() {
  # shellcheck disable=SC2016 # expanded by each new shell
  printf 'if [ -n "${CODEX_THREAD_ID:-}" ] && [ -z "${CLAUDECODE:-}${ANTIGRAVITY_AGENT:-}" ] && [ -r "%s" ]; then . "%s"; fi %s\n' \
    "$CODEX_ENV" "$CODEX_ENV" "$CODEX_MARKER"
}

# This file is sourced by non-interactive zsh, sometimes more than once
# when a shell snapshot is restored. A snapshot can also replace PATH.
codex_env() {
  local owners=$1 owner
  printf '# Owners: %s\n' "$owners"
  cat <<'EOF'
case ${GIT_CONFIG_COUNT-0} in
  ''|*[!0-9]*) echo 'developer-toolkit: invalid GIT_CONFIG_COUNT' >&2; return 1 ;;
esac
export GIT_CONFIG_COUNT=${GIT_CONFIG_COUNT:-0}

# A restored snapshot can reset the count without removing the entries.
# Check the effective list before appending each owner.
dtk_codex_include() {
  local i=0 key value
  while [ "$i" -lt "$GIT_CONFIG_COUNT" ]; do
    key=GIT_CONFIG_KEY_$i value=GIT_CONFIG_VALUE_$i
    if [ -n "${ZSH_VERSION:-}" ]; then
      [ "${(P)key}" = "$1" ] && [ "${(P)value}" = "$2" ] && return 0
    else
      [ "${!key}" = "$1" ] && [ "${!value}" = "$2" ] && return 0
    fi
    i=$((i + 1))
  done
  export "GIT_CONFIG_KEY_$GIT_CONFIG_COUNT=$1"
  export "GIT_CONFIG_VALUE_$GIT_CONFIG_COUNT=$2"
  export GIT_CONFIG_COUNT=$((GIT_CONFIG_COUNT + 1))
}
EOF
  for owner in $owners; do
    valid_owner "$owner" || die "invalid owner in bot config"
    printf "dtk_codex_include 'includeIf.hasconfig:remote.*.url:https://github.com/%s/**.path' '%s'\n" "$owner" "$GITCONFIG"
  done
  cat <<EOF
unset -f dtk_codex_include
export DTK_CONFIG_DIR='$DTK_CONFIG_DIR'
export DTK_CODEX_WIRED=1
case "\$PATH:" in
  "$DTK_CONFIG_DIR/current/scripts/shims:"*) ;;
  *) export PATH="$DTK_CONFIG_DIR/current/scripts/shims:\$PATH" ;;
esac
EOF
}

codex_wired_profile() {
  local line dir=${ZDOTDIR:-$HOME}
  line=$(codex_profile_line)
  if grep -qxF -- "$line" "$dir/.zshenv" 2>/dev/null && grep -qxF -- "$line" "$dir/.zlogin" 2>/dev/null; then
    echo "$dir/.zshenv"
  fi
}

wire_codex() {
  local owners=$1 dir=${ZDOTDIR:-$HOME}
  case $DTK_CONFIG_DIR in
    *[\'\"\\\$\`:]*) die "unsupported character in config folder path: $DTK_CONFIG_DIR" ;;
  esac
  codex_env "$owners" >"$SCRATCH/codex.env"
  replace_file "$CODEX_ENV" "$SCRATCH/codex.env"
  APPEND_LINE=$(codex_profile_line) rewrite_profile "$dir/.zshenv" "$CODEX_MARKER"
  # macOS path_helper runs after .zshenv in a login shell.
  APPEND_LINE=$(codex_profile_line) rewrite_profile "$dir/.zlogin" "$CODEX_MARKER"
  ln -sfn "$PLUGIN_ROOT" "$DTK_CONFIG_DIR/current"
  echo "Wired Codex for $owners through $dir/.zshenv, $dir/.zlogin and $CODEX_ENV. Start a new Codex session."
}

unwire_codex() {
  rewrite_profile "${ZDOTDIR:-$HOME}/.zshenv" "$CODEX_MARKER"
  rewrite_profile "${ZDOTDIR:-$HOME}/.zlogin" "$CODEX_MARKER"
  if [ -f "$CODEX_ENV" ]; then
    rm -f "$CODEX_ENV"
    echo "Removed $CODEX_ENV"
  fi
  echo "Codex sessions started from now on use your own identity everywhere."
}

# Never source a file to check it. Retain the old owners when configure
# has since added another one, but reject partial or obsolete wiring.
codex_wired_owners() {
  local owners
  if [ -r "$CODEX_ENV" ] && [ -f "$GITCONFIG" ]; then
    owners=$(sed -n '1s/^# Owners: //p' "$CODEX_ENV")
    if [[ $owners =~ ^[A-Za-z0-9\ -]+$ ]] && codex_env "$owners" | cmp -s - "$CODEX_ENV"; then
      jq -n --arg owners "$owners" '$owners | split(" ")'
      return
    fi
  fi
  echo '[]'
}
