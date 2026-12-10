#!/bin/bash
# Validates every skill's eval suite, plugin by plugin.
set -euo pipefail
cd "$(dirname "$0")/.."

shopt -s nullglob
validated=0
for skills in plugins/*/skills; do
  suites=("$skills"/*/evals/evals.json)
  [ ${#suites[@]} -gt 0 ] || continue
  eval-magic validate --skill-dir "./$skills"
  validated=$((validated + 1))
done

[ "$validated" -gt 0 ] || echo "No eval suites to validate."
