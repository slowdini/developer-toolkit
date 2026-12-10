#!/bin/bash
# Validates the marketplace and each plugin's manifests and files for Claude Code and, when
# installed, Antigravity.
set -euo pipefail
cd "$(dirname "$0")/.."

claude plugin validate --strict .
for plugin in plugins/*/; do
  claude plugin validate --strict "$plugin"
done

if command -v agy >/dev/null 2>&1; then
  for plugin in plugins/*/; do
    agy plugin validate --strict "$plugin"
  done
fi
