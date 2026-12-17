#!/bin/bash
# Copies the files in shared/ into each plugin that uses them. An install gets only a
# plugin's own folder, so each plugin carries its own copy, and the copies are committed.
#
#   scripts/sync-shared.sh           write the copies
#   scripts/sync-shared.sh --check   change nothing; fail and name each copy that differs
#
# Edit the file in shared/, never a copy.
set -euo pipefail
cd "$(dirname "$0")/.."

# Each line: the original, then the plugins that get a copy at the same path under
# plugins/<plugin>/, with shared/ left off.
COPIES="
shared/lib/common.sh       dtk-dev-tools dtk-maintainer-tools dtk-bot
shared/lib/github-api.sh   dtk-dev-tools dtk-maintainer-tools
shared/hooks/codex.json    dtk-dev-tools dtk-maintainer-tools dtk-bot
shared/hooks/session-start dtk-dev-tools dtk-maintainer-tools dtk-bot
"

mode="write"
case ${1:-} in
  --check) mode="check" ;;
  "") ;;
  *)
    echo "usage: scripts/sync-shared.sh [--check]" >&2
    exit 2
    ;;
esac

differ=""
while read -r original plugins; do
  [ -n "$original" ] || continue
  rel=${original#shared/}
  case $rel in
    lib/*) rel=scripts/$rel ;;
  esac
  for plugin in $plugins; do
    copy=plugins/$plugin/$rel
    if [ "$mode" = check ]; then
      cmp -s "$original" "$copy" || differ="$differ $copy"
    else
      mkdir -p "$(dirname "$copy")"
      cp -p "$original" "$copy"
    fi
  done
done <<<"$COPIES"

if [ -n "$differ" ]; then
  echo "These copies differ from the files in shared/. Run scripts/sync-shared.sh:$differ" >&2
  exit 1
fi
