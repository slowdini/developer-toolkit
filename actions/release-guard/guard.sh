#!/bin/bash
# release-guard: fails a pull request into the release branch that isn't a release.
#
# A merge into the release branch ships, so the pull request has to come from a branch of
# this repository that releases come from, and has to raise the version above the latest
# release.
#
# Reads HEAD_REF, HEAD_REPO, ALLOWED_HEADS and VERSION_COMMAND from the environment, next
# to GITHUB_REPOSITORY, which GitHub sets.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=../lib/release.sh
. "$(dirname "${BASH_SOURCE[0]}")/../lib/release.sh"

HEAD_REF=${HEAD_REF:-}
HEAD_REPO=${HEAD_REPO:-}
ALLOWED_HEADS=${ALLOWED_HEADS:-dev hotfix/*}

allowed=""
# The patterns are matched against the branch name, never against files.
set -f
for pattern in $ALLOWED_HEADS; do
  # shellcheck disable=SC2254 # the pattern is meant to match as a glob
  case $HEAD_REF in
    $pattern) allowed=1 ;;
  esac
done
set +f
[ -n "$allowed" ] \
  || fail "A release comes from one of these branches: $ALLOWED_HEADS. This pull request comes from ${HEAD_REF:-an unknown branch}."
# A fork can have a branch of any name, so the name alone says nothing.
[ "$HEAD_REPO" = "$GITHUB_REPOSITORY" ] \
  || fail "A release comes from a branch of $GITHUB_REPOSITORY itself. This pull request comes from ${HEAD_REPO:-a fork that is gone}."
echo "Releasing from $HEAD_REF."

read_version
read_latest_release
if [ -z "$LATEST_RELEASE" ]; then
  echo "No release tag yet, so $CURRENT_VERSION is the first release."
  exit 0
fi
version_gt "$CURRENT_VERSION" "$LATEST_RELEASE" \
  || fail "The version ($CURRENT_VERSION) must be greater than the latest release (v$LATEST_RELEASE). Raise it before releasing."
echo "Releasing $CURRENT_VERSION, after v$LATEST_RELEASE."
