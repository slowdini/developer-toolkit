#!/bin/bash
# The parts of bot-setup that read and edit files belonging to the user: Claude Code's
# settings and the shell profile. Source it; don't run it.
#
# It expects SETTINGS, MARKER, STAMP and SDT_CONFIG_DIR to be set, and die from common.sh.

# jq helpers for the GIT_CONFIG_* entries in the settings' env block. Git reads them as
# a numbered list, so adding or removing one means renumbering the rest.
# shellcheck disable=SC2016,SC2034 # jq's variables, not the shell's; bot-setup uses it too
JQ_GIT_ENV='
def entries: . as $root
  | [range(0; ((($root.env // {}).GIT_CONFIG_COUNT // "0") | tonumber)) as $i
     | {key: $root.env["GIT_CONFIG_KEY_\($i)"], value: $root.env["GIT_CONFIG_VALUE_\($i)"]}];
def set_entries($list):
  ((.env // {})
    | with_entries(select(.key | test("^GIT_CONFIG_(COUNT|KEY_[0-9]+|VALUE_[0-9]+)$") | not))) as $rest
  | .env = ($rest
      + (reduce range(0; $list | length) as $i ({};
          . + {"GIT_CONFIG_KEY_\($i)": $list[$i].key, "GIT_CONFIG_VALUE_\($i)": $list[$i].value}))
      + (if ($list | length) > 0 then {GIT_CONFIG_COUNT: ($list | length | tostring)} else {} end))
  | if .env == {} then del(.env) else . end;
def include_key($owner): "includeIf.hasconfig:remote.*.url:https://github.com/\($owner)/**.path";
def owner_of:
  capture("^includeIf\\.hasconfig:remote\\.\\*\\.url:https://github\\.com/(?<owner>[^/]+)/\\*\\*\\.path$")
  | .owner;
def owners_pointing_at($path): [entries[] | select(.value == $path) | .key | owner_of];
'


backup() {
  [ -f "$1" ] || return 0
  cp -p "$1" "$1.sdt-backup-$STAMP"
}

# Replaces file $1 with file $2 when they differ, keeping a backup. Writes through a
# symlink rather than replacing it, since dotfiles are often links into another folder.
replace_file() {
  local file=$1 new=$2
  if [ -f "$file" ] && cmp -s "$file" "$new"; then
    rm -f "$new"
    return 1
  fi
  backup "$file"
  mkdir -p "$(dirname "$file")"
  cat "$new" >"$file"
  rm -f "$new"
}

settings_json() {
  if [ -f "$SETTINGS" ]; then
    jq . "$SETTINGS" 2>/dev/null || die "$SETTINGS isn't valid JSON, so it was left alone"
  else
    echo '{}'
  fi
}

# Writes the settings in $1 unless they say the same as the file already does.
write_settings() {
  local new=$1 current tmp
  current=$(settings_json)
  if [ "$(jq -S -c . <<<"$current")" = "$(jq -S -c . <<<"$new")" ] && [ -f "$SETTINGS" ]; then
    return 1
  fi
  tmp=$(mktemp "${TMPDIR:-/tmp}/sdt.XXXXXX")
  jq . <<<"$new" >"$tmp"
  replace_file "$SETTINGS" "$tmp"
}

default_profile() {
  case $(basename "${SHELL:-}") in
    zsh) echo "$HOME/.zshrc" ;;
    bash) echo "$HOME/.bashrc" ;;
    *) die "can't tell which shell profile to use; name it with --profile" ;;
  esac
}

profile_line() {
  # shellcheck disable=SC2016 # the profile expands these, not this script
  printf 'if [ -n "${CLAUDECODE:-}" ]; then PATH="%s/current/scripts/shims:$PATH"; fi %s: gh acts as the bot in bot repositories\n' \
    "$SDT_CONFIG_DIR" "$MARKER"
}

# Rewrites profile $1: drops the lines holding any of the remaining arguments, then
# appends the shim line when ADD_SHIM_LINE is set.
rewrite_profile() {
  local file=$1 tmp pattern
  shift
  tmp=$(mktemp "${TMPDIR:-/tmp}/sdt.XXXXXX")
  if [ -f "$file" ]; then
    cat "$file" >"$tmp"
    for pattern in "$@"; do
      { grep -vF -- "$pattern" "$tmp" || true; } >"$tmp.next"
      mv "$tmp.next" "$tmp"
    done
    # A last line without a newline would swallow the line added below.
    [ -z "$(tail -c 1 "$tmp")" ] || echo >>"$tmp"
  fi
  [ -z "${ADD_SHIM_LINE:-}" ] || profile_line >>"$tmp"
  if [ ! -f "$file" ] && [ ! -s "$tmp" ]; then
    rm -f "$tmp"
    return 1
  fi
  replace_file "$file" "$tmp"
}
