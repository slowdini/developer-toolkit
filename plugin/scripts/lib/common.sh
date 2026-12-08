#!/bin/bash
# Shared by the scripts in plugin/scripts. Source it; don't run it.
#
# The config lives outside the plugin, in a folder that survives plugin updates, because
# git runs github-bot as a credential helper with none of Claude Code's environment.

SDT_CONFIG_DIR=${SDT_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/solo-developer-toolkit}
SDT_PROGRAM=${SDT_PROGRAM:-$(basename "$0")}

die() {
  echo "$SDT_PROGRAM: $*" >&2
  exit 1
}

# Sets APP_SLUG, APP_ID, BOT_USER_ID, KEYCHAIN_SERVICE and OWNERS from the config file.
load_config() {
  [ -f "$SDT_CONFIG_DIR/config" ] \
    || die "the bot isn't set up yet: $SDT_CONFIG_DIR/config is missing. The set-up-github-bot skill creates it."
  # shellcheck source=/dev/null
  . "$SDT_CONFIG_DIR/config"
  APP_SLUG=${APP_SLUG:-}
  APP_ID=${APP_ID:-}
  BOT_USER_ID=${BOT_USER_ID:-}
  KEYCHAIN_SERVICE=${KEYCHAIN_SERVICE:-claude-github-bot}
  OWNERS=${OWNERS:-}
}

# --- Key store ---
# The App's private key is stored base64-encoded. The macOS Keychain is the only backend
# so far; another one is a new branch in each of these functions. SDT_KEYSTORE names the
# backend, and by default it follows the platform.

keystore_require() {
  case ${SDT_KEYSTORE:-auto} in
    keychain) ;;
    auto)
      [ "$(uname -s)" = Darwin ] \
        || die "only the macOS Keychain is supported as a key store so far"
      ;;
    *) die "unknown key store: $SDT_KEYSTORE" ;;
  esac
}

keystore_has() {
  security find-generic-password -s "$KEYCHAIN_SERVICE" -a private-key >/dev/null 2>&1
}

# Prints the base64-encoded key.
keystore_get() {
  security find-generic-password -s "$KEYCHAIN_SERVICE" -a private-key -w 2>/dev/null
}

# Stores the base64-encoded key it reads from stdin, replacing any earlier one.
keystore_put() {
  local value line
  value=$(cat)
  [ -n "$value" ] || die "no key to store"
  # The key goes to security on stdin, because a command line can be read by every user
  # on the machine. security reads at most 4095 characters of a line and stores a
  # cut-off key without complaint, so a longer line is refused here.
  line="add-generic-password -U -s $KEYCHAIN_SERVICE -a private-key -w $value"
  [ ${#line} -le 4000 ] || die "the key is too long to hand to the Keychain safely"
  printf '%s\n' "$line" | security -i >/dev/null || die "the key store didn't take the key"
  [ "$(keystore_get)" = "$value" ] || die "the key store didn't keep the key intact"
}

# --- Platform differences ---

# A file's modification time in seconds since the epoch. GNU stat takes -c, BSD stat -f.
file_mtime() {
  if stat -c %Y "$1" >/dev/null 2>&1; then
    stat -c %Y "$1"
  else
    stat -f %m "$1"
  fi
}

# --- Repositories ---

# gh with your own sign-in instead of the bot's token, for what only an admin may read
# or change. SDT_GH_AS_USER tells the shim to stand aside. A GH_TOKEN that holds a GitHub
# App's installation token, which starts with ghs_, is left out. Any other GH_TOKEN is
# your own sign-in, and stays.
gh_user() {
  case ${GH_TOKEN:-} in
    ghs_*) SDT_GH_AS_USER=1 env -u GH_TOKEN gh "$@" ;;
    *) SDT_GH_AS_USER=1 gh "$@" ;;
  esac
}

valid_repo() { [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$ ]]; }

# Prints owner/repo for a github.com URL in any form git takes: HTTPS, with or without
# a user name, scp-style SSH, or ssh://. Fails for anything else.
github_repo() {
  local re='^(https?://|ssh://|git://)?([^@/]*@)?github\.com(:[0-9]+)?[:/]([A-Za-z0-9][A-Za-z0-9-]*)/([A-Za-z0-9._-]+)/?$'
  [[ $1 =~ $re ]] || return 1
  local name=${BASH_REMATCH[5]}
  printf '%s/%s' "${BASH_REMATCH[4]}" "${name%.git}"
}

# owner/repo of the current directory's origin remote.
repo_from_cwd() {
  local url
  url=$(git remote get-url origin 2>/dev/null) \
    || die "not in a git repository with an origin remote"
  github_repo "$url" || die "the origin remote isn't a github.com repository"
}

lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

# True when git in the current directory commits as a GitHub App bot.
commits_as_bot() {
  [[ $(git config user.email 2>/dev/null) == *'[bot]@users.noreply.github.com' ]]
}
