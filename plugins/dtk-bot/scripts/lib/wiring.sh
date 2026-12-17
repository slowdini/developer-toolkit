#!/bin/bash
# The parts of bot-setup that read and edit files belonging to the user: Claude Code's
# settings, Antigravity's env file, and the shell profile. Source it; don't run it.
#
# It expects SETTINGS, AGY_ENV, GITCONFIG, OWNERS, MARKER, AGY_MARKER, STAMP and
# DTK_CONFIG_DIR to be set, and die from common.sh.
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

AGY_MARKER="# developer-toolkit-antigravity"
CHANGED=""
SCRATCH=""

# Makes a private folder for the files being built, and removes it when the script
# ends, however it ends. The settings can hold the user's own secrets.
use_scratch() {
  SCRATCH=$(mktemp -d "${TMPDIR:-/tmp}/dtk.XXXXXX") || die "couldn't make a temporary folder"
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
    backup="$file.dtk-backup-$STAMP"
    # Two harnesses can edit .zshenv within the same second.
    while [ -e "$backup" ] || [ -L "$backup" ]; do backup=$backup.next; done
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

default_antigravity_profile() {
  case $(basename "${SHELL:-}") in
    zsh) echo "${ZDOTDIR:-$HOME}/.zshenv" ;;
    *) die "Antigravity runs non-interactive shells, which only zsh wires automatically (~/.zshenv); switch to zsh or name a file with --profile" ;;
  esac
}

# The line defines a function and leaves PATH alone. Claude Code builds the shell of each
# session from the profile and keeps only the functions and aliases the profile
# defines; a session's PATH comes from Claude Code's own process, so a profile line that
# changes PATH never reaches a session. The function runs plain gh when the plugin is
# gone, and the shim leaves gh alone wherever git doesn't commit as the bot, which is
# every shell outside Claude Code.
profile_line() {
  local shim="$DTK_CONFIG_DIR/current/scripts/shims/gh"
  # shellcheck disable=SC2016 # the profile expands these, not this script
  printf 'gh() { if [ -x "%s" ]; then "%s" "$@"; else command gh "$@"; fi; } %s: gh acts as the bot in bot repositories\n' \
    "$shim" "$shim" "$MARKER"
}

antigravity_profile_line() {
  # shellcheck disable=SC2016 # the profile expands this, not this script
  printf 'if [ -n "${ANTIGRAVITY_AGENT:-}" ] && [ -f "%s" ]; then . "%s"; fi %s: git and gh act as the bot in Antigravity\n' \
    "$AGY_ENV" "$AGY_ENV" "$AGY_MARKER"
}

# Writes Antigravity's environment file holding GIT_CONFIG_* entries and shims PATH.
write_antigravity_env() {
  local owners_str=${1:-}
  case $DTK_CONFIG_DIR in
    *[\'\"\\\$\`]*) die "the config folder's path can't hold a quote, a backslash, a dollar sign or a backtick: $DTK_CONFIG_DIR" ;;
  esac
  local new="$SCRATCH/antigravity.env" owner i=0 owners=()
  for owner in $owners_str; do
    owners+=("$owner")
  done
  {
    echo "# Written by bot-setup. Antigravity sessions source this from ~/.zshenv."
    echo "export GIT_CONFIG_COUNT=${#owners[@]}"
    for owner in "${owners[@]}"; do
      printf "export GIT_CONFIG_KEY_%d='includeIf.hasconfig:remote.*.url:https://github.com/%s/**.path'\n" "$i" "$owner"
      printf "export GIT_CONFIG_VALUE_%d='%s'\n" "$i" "$GITCONFIG"
      i=$((i + 1))
    done
    printf 'case ":$PATH:" in\n'
    printf '  *":%s/current/scripts/shims:"*) ;;\n' "$DTK_CONFIG_DIR"
    # shellcheck disable=SC2016 # written file expands PATH when sourced
    printf '  *) export PATH="%s/current/scripts/shims:$PATH" ;;\n' "$DTK_CONFIG_DIR"
    printf 'esac\n'
  } >"$new" || die "couldn't write in the temporary folder"
  CHANGED=""
  if [ -f "$AGY_ENV" ] && cmp -s "$AGY_ENV" "$new"; then
    return 0
  fi
  mkdir -p "$(dirname "$AGY_ENV")" || die "couldn't make the folder for $AGY_ENV"
  cat "$new" >"$AGY_ENV" || die "couldn't write $AGY_ENV"
  CHANGED=1
}

wire_claude() {
  local owners_str=$1 profile=${2:-} current new owners_json
  [ -n "$profile" ] || profile=$(default_profile)
  current=$(settings_json)
  owners_json=$(jq -n --arg owners "$owners_str" '$owners | split(" ") | map(select(. != ""))')
  new=$(printf '%s' "$current" | jq --argjson owners "$owners_json" --arg path "$GITCONFIG" "$JQ_GIT_ENV"'
    ($owners | map({key: include_key(.), value: $path})) as $want
    | set_entries((entries | map(select(.key as $key | all($want[]; .key != $key)))) + $want)')
  write_settings "$new"
  if [ -n "$CHANGED" ]; then
    echo "Added the git include for $owners_str to $SETTINGS"
  else
    echo "The git include for $owners_str is already in $SETTINGS"
  fi
  ADD_SHIM_LINE=1
  rewrite_profile "$profile" "$MARKER"
  if [ -n "$CHANGED" ]; then
    echo "Added gh's shim to $profile"
  else
    echo "gh's shim is already in $profile"
  fi
  echo "Start a new Claude Code session to pick this up."
}

wire_antigravity() {
  local owners_str=$1 profile=${2:-}
  [ -n "$profile" ] || profile=$(default_antigravity_profile)
  write_antigravity_env "$owners_str"
  if [ -n "$CHANGED" ]; then
    echo "Wrote Antigravity's environment for $owners_str to $AGY_ENV"
  else
    echo "Antigravity's environment for $owners_str is already in $AGY_ENV"
  fi
  APPEND_LINE=$(antigravity_profile_line)
  rewrite_profile "$profile" "$AGY_MARKER"
  if [ -n "$CHANGED" ]; then
    echo "Added Antigravity's bot hook to $profile"
  else
    echo "Antigravity's bot hook is already in $profile"
  fi
  echo "Start a new Antigravity session to pick this up."
}

unwire_claude() {
  local profile=${1:-} current new
  [ -n "$profile" ] || profile=$(default_profile)
  if [ -f "$SETTINGS" ]; then
    current=$(settings_json)
    new=$(printf '%s' "$current" | jq --arg path "$GITCONFIG" "$JQ_GIT_ENV"'
      set_entries(entries | map(select(.value != $path)))')
    write_settings "$new"
    [ -z "$CHANGED" ] || echo "Removed the git include from $SETTINGS"
  fi
  rewrite_profile "$profile" "$MARKER"
  [ -z "$CHANGED" ] || echo "Removed gh's shim from $profile"
  echo "Claude Code sessions started from now on use your own identity everywhere."
}

unwire_antigravity() {
  local profile=${1:-}
  [ -n "$profile" ] || profile=$(default_antigravity_profile)
  rewrite_profile "$profile" "$AGY_MARKER"
  [ -z "$CHANGED" ] || echo "Removed Antigravity's bot hook from $profile"
  if [ -f "$AGY_ENV" ]; then
    rm -f "$AGY_ENV"
    echo "Removed $AGY_ENV"
  fi
  echo "Antigravity sessions started from now on use your own identity everywhere."
}

# Prints a JSON array of owner names in antigravity.env whose value points at $GITCONFIG.
antigravity_wired_owners() {
  if [ ! -f "$AGY_ENV" ]; then
    echo '[]'
    return 0
  fi
  local line idx key val keys="" vals=""
  while IFS= read -r line; do
    case $line in
      "export GIT_CONFIG_KEY_"*"='includeIf.hasconfig:remote.*.url:https://github.com/"*"/**.path'")
        idx=${line#export GIT_CONFIG_KEY_}
        idx=${idx%%=*}
        key=${line#export GIT_CONFIG_KEY_*=\'includeIf.hasconfig:remote.*.url:https://github.com/}
        key=${key%/**.path\'}
        keys="$keys$idx"$'\t'"$key"$'\n'
        ;;
      "export GIT_CONFIG_VALUE_"*"='"*"'")
        idx=${line#export GIT_CONFIG_VALUE_}
        idx=${idx%%=*}
        val=${line#*=}
        val=${val#\'}
        val=${val%\'}
        vals="$vals$idx"$'\t'"$val"$'\n'
        ;;
    esac
  done <"$AGY_ENV"
  jq -n --arg keys "$keys" --arg vals "$vals" --arg gitconfig "$GITCONFIG" '
    def parse($text):
      [($text | split("\n")[] | select(. != "") | split("\t") | {key: .[0], value: .[1]})]
      | from_entries;
    (parse($keys)) as $k
    | (parse($vals)) as $v
    | [$k | to_entries[] | select($v[.key] == $gitconfig) | .value]
  '
}

# Rewrites profile $1: drops the lines holding any of the remaining arguments, then
# appends APPEND_LINE (or profile_line when ADD_SHIM_LINE is set).
rewrite_profile() {
  local file=$1 new="$SCRATCH/profile" pattern add_line=${APPEND_LINE:-}
  shift
  CHANGED=""
  if [ -z "$add_line" ] && [ -n "${ADD_SHIM_LINE:-}" ]; then
    add_line=$(profile_line)
  fi
  ADD_SHIM_LINE=""
  APPEND_LINE=""
  : >"$new" || die "couldn't write in the temporary folder"
  if [ -f "$file" ]; then
    if [ -n "$add_line" ] && [ "$#" -eq 1 ] && grep -qxF -- "$add_line" "$file" \
      && [ "$(grep -cF -- "$1" "$file")" = 1 ]; then
      return 0
    fi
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
  if [ -n "$add_line" ]; then
    # A last line without a newline would swallow the line added here.
    [ ! -s "$new" ] || [ -z "$(tail -c 1 "$new")" ] || echo >>"$new"
    printf '%s\n' "$add_line" >>"$new"
  fi
  if [ ! -f "$file" ] && [ ! -s "$new" ]; then
    return 0
  fi
  replace_file "$file" "$new"
}
