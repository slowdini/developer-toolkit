#!/bin/bash
# merge-base-in: tests a pull request merged with its base branch as the base is now.
#
# A pull_request run checks out the merge commit GitHub made when the run was triggered,
# and a re-run checks out that same commit. recheck-pull-requests re-runs a pull request's
# checks after its base moves, so this checks out the pull request's head and merges the
# base branch as it is at run time.
#
# Reads EVENT_NAME, BASE_REF and HEAD_SHA from the environment, next to GITHUB_RUN_ATTEMPT,
# which GitHub sets. Runs in the repository actions/checkout made.
set -euo pipefail

fail() {
  echo "::error::$*"
  exit 1
}

if [ "${EVENT_NAME:-}" != pull_request ]; then
  echo "A ${EVENT_NAME:-} run has no base to merge in, so the checkout stays as it is."
  exit 0
fi

# actions/checkout fetches one commit by default. The merge needs the history back to
# where the branches meet, and the head commit itself.
unshallow=""
if [ "$(git rev-parse --is-shallow-repository)" = true ]; then unshallow=--unshallow; fi
git fetch -q --no-tags ${unshallow:+"$unshallow"} origin \
  "+refs/heads/$BASE_REF:refs/remotes/origin/$BASE_REF" "$HEAD_SHA" \
  || fail "Couldn't fetch $BASE_REF and $HEAD_SHA from origin. The step uses the credentials actions/checkout keeps, so leave its persist-credentials input at its default."
base=$(git rev-parse "refs/remotes/origin/$BASE_REF")

# The pull request's checks read this line to tell which base a run tested.
echo "Checking $HEAD_SHA merged with $BASE_REF@$base, attempt ${GITHUB_RUN_ATTEMPT:-1}"
git checkout -q --detach "$HEAD_SHA"
if ! git -c user.name=merge-base-in -c user.email=merge-base-in@invalid \
  merge -q --no-edit "$base"; then
  git merge --abort || true
  fail "$HEAD_SHA doesn't merge cleanly with $BASE_REF@$base, which has moved since the pull request was last pushed. Merge $BASE_REF into the branch and resolve the conflict."
fi
