#!/bin/bash
# Validates the plugin manifests and files for Claude Code and, when installed, Antigravity.
set -euo pipefail
cd "$(dirname "$0")/.."

claude plugin validate --strict .
claude plugin validate --strict plugin

if command -v agy >/dev/null 2>&1; then
  agy plugin validate --strict plugin
fi
