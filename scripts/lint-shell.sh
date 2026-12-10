#!/bin/bash
# Runs shellcheck over every shell script in the repository: files ending in .sh, and
# files without an extension whose first line is a bash or sh shebang.
set -euo pipefail
cd "$(dirname "$0")/.."

files=()
while IFS= read -r file; do
  [ -f "$file" ] || continue
  case $file in
    *.sh) files+=("$file") ;;
    *.*) ;;
    *) head -n 1 "$file" | grep -qE '^#!.*[/ ](ba)?sh( |$)' && files+=("$file") ;;
  esac
done < <(git ls-files --cached --others --exclude-standard -- plugins shared actions scripts tests)

if [ ${#files[@]} -eq 0 ]; then
  echo "No shell scripts to lint."
  exit 0
fi

shellcheck -x "${files[@]}"
echo "shellcheck passed on ${#files[@]} files."
