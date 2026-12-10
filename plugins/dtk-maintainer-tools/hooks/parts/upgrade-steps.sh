# shellcheck shell=bash
# The session-start hook's part for upgrade steps. The hook sources this file.

# upgrade_steps_context CWD PLUGIN_ROOT
#
# Where the plugin has an upgrade step that the repository's record of reviewed steps
# doesn't name, prints which skill takes it up. The record counts as it is on the
# default branch when last fetched and as it is in the working tree: a branch can be
# older than the one, and the upgrade's own branch is ahead of it. The record counts
# under its name before 0.4.0 too, until step 0003-record-file-name renames it. A
# repository that keeps no record is told nothing.
upgrade_steps_context() {
  local cwd=$1 plugin_root=$2 top record="" path file id
  [ -n "$plugin_root" ] || return 0
  top=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null) || return 0
  for path in .github/developer-toolkit.json .github/solo-developer-toolkit.json; do
    record="$record$(git -C "$cwd" show "origin/HEAD:$path" 2>/dev/null)"
    record="$record$(cat "$top/$path" 2>/dev/null)"
  done
  [[ $record == *'"upgrades_reviewed"'* ]] || return 0
  for file in "$plugin_root"/upgrades/[0-9][0-9][0-9][0-9]-*.md; do
    [ -f "$file" ] || continue
    id=${file##*/}
    id=${id%.md}
    if [[ $record != *"\"$id\""* ]]; then
      printf '%s' "Upgrade steps are pending: use \`dtk-maintainer-tools:upgrade-toolkit\`."
      return 0
    fi
  done
}
