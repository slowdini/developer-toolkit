#!/bin/bash
# The parts of bot-setup that read and edit files belonging to the user: Claude Code's
# settings and the shell profile. Source it; don't run it.
#
# It expects SETTINGS, MARKER, STAMP and SDT_CONFIG_DIR to be set, and die from common.sh.
#
# The functions that write report through CHANGED instead of their exit status: it is
# 1 after a write and empty when the file already said the same. Call them as plain
# statements, never in an `if`. Bash switches `set -e` off for everything a condition
# runs, and a write that failed would then be reported as done.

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

CHANGED=""
SCRATCH=""

# Makes a private folder for the files being built, and removes it when the script
# ends, however it ends. The settings can hold the user's own secrets.
use_scratch() {
  SCRATCH=$(mktemp -d "${TMPDIR:-/tmp}/sdt.XXXXXX") || die "couldn't make a temporary folder"
  trap 'rm -rf "$SCRATCH"' EXIT
}

# Replaces file $1 with file $2 when they differ, keeping a copy of the old one. Writes
# through a symlink rather than replacing it, since dotfiles are often links into
# another folder.
replace_file() {
  local file=$1 new=$2 backup=""
  CHANGED=""
  if [ -f "$file" ] && cmp -s "$file" "$new"; then
    return 0
  fi
  if [ -f "$file" ]; then
    backup="$file.sdt-backup-$STAMP"
    cp -p "$file" "$backup" || die "couldn't back up $file, so it was left alone"
  fi
  mkdir -p "$(dirname "$file")" || die "couldn't make the folder for $file"
  cat "$new" >"$file" \
    || die "couldn't write $file${backup:+. A copy from before this run is at $backup}"
  CHANGED=1
}

# Prints the settings as JSON. An empty or missing file counts as no settings; it fails
# for a file that holds anything but a JSON object.
read_settings() {
  if [ ! -s "$SETTINGS" ]; then
    echo '{}'
    return 0
  fi
  jq -e 'if type == "object" then . else empty end' "$SETTINGS" 2>/dev/null
}

settings_json() {
  read_settings || die "$SETTINGS isn't a JSON object, so it was left alone"
}

# Writes the settings in $1 unless the file already says the same.
write_settings() {
  local new=$1 current
  CHANGED=""
  current=$(settings_json) || exit 1
  if [ -f "$SETTINGS" ] \
    && [ "$(printf '%s' "$current" | jq -S -c .)" = "$(printf '%s' "$new" | jq -S -c .)" ]; then
    return 0
  fi
  printf '%s' "$new" | jq . >"$SCRATCH/settings" || die "couldn't build the new settings"
  replace_file "$SETTINGS" "$SCRATCH/settings"
}

default_profile() {
  case $(basename "${SHELL:-}") in
    zsh) echo "$HOME/.zshrc" ;;
    bash) echo "$HOME/.bashrc" ;;
    *) die "can't tell which shell profile to use; name it with --profile" ;;
  esac
}

# The line defines a function and leaves PATH alone. Claude Code builds the shell of each
# session from the profile and keeps only the functions and aliases the profile
# defines; a session's PATH comes from Claude Code's own process, so a profile line that
# changes PATH never reaches a session. The function runs plain gh when the plugin is
# gone, and the shim leaves gh alone wherever git doesn't commit as the bot, which is
# every shell outside Claude Code.
profile_line() {
  local shim="$SDT_CONFIG_DIR/current/scripts/shims/gh"
  # shellcheck disable=SC2016 # the profile expands these, not this script
  printf 'gh() { if [ -x "%s" ]; then "%s" "$@"; else command gh "$@"; fi; } %s: gh acts as the bot in bot repositories\n' \
    "$shim" "$shim" "$MARKER"
}

# Rewrites profile $1: drops the lines holding any of the remaining arguments, then
# appends the shim line when ADD_SHIM_LINE is set.
rewrite_profile() {
  local file=$1 new="$SCRATCH/profile" pattern
  shift
  CHANGED=""
  : >"$new" || die "couldn't write in the temporary folder"
  if [ -f "$file" ]; then
    cat "$file" >"$new" || die "couldn't read $file"
    for pattern in "$@"; do
      # A file without the pattern is left byte for byte as it is: grep would add a
      # newline to a last line that has none.
      grep -qF -- "$pattern" "$new" || continue
      # grep exits 1 when it drops every line, which is not a failure here.
      grep -vF -- "$pattern" "$new" >"$new.next" || [ $? -eq 1 ] || die "couldn't read $file"
      mv "$new.next" "$new" || die "couldn't write in the temporary folder"
    done
  fi
  if [ -n "${ADD_SHIM_LINE:-}" ]; then
    # A last line without a newline would swallow the line added here.
    [ ! -s "$new" ] || [ -z "$(tail -c 1 "$new")" ] || echo >>"$new"
    profile_line >>"$new"
  fi
  if [ ! -f "$file" ] && [ ! -s "$new" ]; then
    return 0
  fi
  replace_file "$file" "$new"
}
