#!/bin/bash
# Shared by the scripts of every plugin in this repository. Source it; don't run it.
#
# The original is shared/lib/common.sh. scripts/sync-shared.sh copies it into each
# plugin's scripts/lib/, because an install gets only the plugin's own folder: edit the
# original, then run that script.
#
# SDT_CONFIG_DIR is the bot's config folder. It lives outside the plugins, in a folder
# that survives plugin updates, because git runs github-bot as a credential helper with
# none of Claude Code's environment.

SDT_CONFIG_DIR=${SDT_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/solo-developer-toolkit}
SDT_PROGRAM=${SDT_PROGRAM:-$(basename "$0")}

die() {
  echo "$SDT_PROGRAM: $*" >&2
  exit 1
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
