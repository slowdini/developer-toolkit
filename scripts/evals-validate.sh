#!/bin/bash
# Validates every skill's eval suite. Passes while no skill has one yet.
set -euo pipefail
cd "$(dirname "$0")/.."

shopt -s nullglob
suites=(plugin/skills/*/evals/evals.json)
if [ ${#suites[@]} -eq 0 ]; then
  echo "No eval suites to validate."
  exit 0
fi

eval-magic validate --skill-dir ./plugin/skills
