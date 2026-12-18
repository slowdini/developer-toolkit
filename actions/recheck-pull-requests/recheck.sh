#!/bin/bash
# recheck-pull-requests: re-runs each open pull request's checks after its base moves.
#
# A pull request's checks test it merged with its base as the base was when they ran, and
# GitHub doesn't run them again when the base moves. So two pull requests that each pass
# can merge and break the base together. This runs on a push to the base and re-runs each
# open pull request's latest run of WORKFLOW, which merge-base-in makes test the base as
# it is now. The re-run's result replaces the earlier one, so a pull request that no
# longer passes can't merge until it does. A workflow_dispatch run would not do: GitHub
# doesn't count it toward the pull request's required checks.
#
# Reads WORKFLOW and BASE from the environment, next to GH_TOKEN, GITHUB_REPOSITORY,
# GITHUB_RUN_ID and GITHUB_STEP_SUMMARY, which GitHub sets.
set -euo pipefail

fail() {
  echo "::error::$*"
  exit 1
}

repo=$GITHUB_REPOSITORY
summary=${GITHUB_STEP_SUMMARY:-/dev/null}
# How long to wait for a cancelled run to stop, in polls five seconds apart.
STOP_POLLS=24

# Prints what happened to one pull request, as an annotation when LEVEL is notice or
# warning, and adds it to the job's summary.
report() {
  local level=$1 message=$2
  if [ -n "$level" ]; then echo "::$level::$message"; else echo "$message"; fi
  echo "- $message" >> "$summary"
}

# A run whose latest attempt started after this push already merges the base as it is.
pushed=$(gh api "repos/$repo/actions/runs/$GITHUB_RUN_ID" --jq .run_started_at) \
  || fail "Couldn't read when this run started."

# Pull requests from forks are left alone: their runs can wait on a maintainer's
# approval, and running a fork's code again is the maintainer's call.
prs=$(gh api --paginate "repos/$repo/pulls?state=open&base=$BASE&per_page=100" \
  --jq ".[] | select(.head.repo.full_name == \"$repo\") | \"\(.number) \(.head.sha)\"") \
  || fail "Couldn't list the open pull requests into $BASE."
echo "### Pull requests into $BASE" >> "$summary"
if [ -z "$prs" ]; then
  report "" "No open pull requests into $BASE."
  exit 0
fi

# GitHub shows a commit's latest run of a check, so the newest run is the one to repeat.
while read -r number sha <&3; do
  if ! run=$(gh api "repos/$repo/actions/workflows/$WORKFLOW/runs?event=pull_request&head_sha=$sha&per_page=100" \
    --jq '[.workflow_runs[]] | max_by(.run_number) // empty | "\(.id) \(.status) \(.run_started_at)"'); then
    report warning "#$number: couldn't look up its runs of $WORKFLOW, so they weren't re-run."
    continue
  fi
  if [ -z "$run" ]; then
    report notice "#$number: no run of $WORKFLOW for $sha to re-run."
    continue
  fi
  read -r id status started <<< "$run"
  if [[ $started > $pushed ]]; then
    report "" "#$number: run $id started after the push, so it already tests $BASE as it is now."
    continue
  fi

  # A run that is still going tests the old base. Stop it, as a run can only be re-run
  # once it has finished.
  if [ "$status" != completed ]; then
    gh api -X POST "repos/$repo/actions/runs/$id/cancel" > /dev/null || true
    polls=0
    until [ "$(gh api "repos/$repo/actions/runs/$id" --jq .status)" = completed ]; do
      polls=$((polls + 1))
      [ "$polls" -lt "$STOP_POLLS" ] || break
      sleep 5
    done
    if [ "$polls" -ge "$STOP_POLLS" ]; then
      report warning "#$number: run $id didn't stop within two minutes of being cancelled, so it wasn't re-run."
      continue
    fi
  fi

  if gh api -X POST "repos/$repo/actions/runs/$id/rerun" > /dev/null; then
    report "" "#$number: re-ran run $id."
  else
    report warning "#$number: GitHub refused to re-run run $id."
  fi
done 3<<< "$prs"
