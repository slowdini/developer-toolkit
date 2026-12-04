#!/bin/bash
# publish-release: tags the version that reached the release branch and publishes its
# GitHub release. It does nothing when that version is tagged already.
#
# The notes are the body of the pull request this commit merged, or GitHub's generated
# notes when nobody filled the body in.
#
# Reads VERSION_COMMAND, TITLE and GH_TOKEN from the environment, next to what GitHub
# sets: GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_OUTPUT and RUNNER_TEMP.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=../lib/release.sh
. "$(dirname "${BASH_SOURCE[0]}")/../lib/release.sh"

output() {
  echo "$1=$2" >>"$GITHUB_OUTPUT"
}

[[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]] || fail "GITHUB_SHA isn't a commit: $GITHUB_SHA"

read_version
tag="v$CURRENT_VERSION"
output tag "$tag"
output version "$CURRENT_VERSION"

# ls-remote exits 2 when origin has no such tag, and with something else when it
# couldn't ask.
status=0
git ls-remote --exit-code --tags --refs origin "refs/tags/$tag" >/dev/null || status=$?
case $status in
  0)
    echo "$tag is already tagged, so there's nothing to release."
    output is-new false
    exit 0
    ;;
  2) ;;
  *) fail "Couldn't read the tags from origin." ;;
esac

notes="$RUNNER_TEMP/release-notes.md"
body=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls" \
  --jq "map(select(.merge_commit_sha == \"$GITHUB_SHA\")) | .[0].body // \"\"") \
  || fail "Couldn't read the pull request this commit merged."
if [ -n "$body" ] && ! printf '%s' "$body" | is_placeholder; then
  echo "Using the release pull request's body as the notes."
  printf '%s\n' "$body" >"$notes"
else
  echo "Using GitHub's generated notes."
  read_latest_release
  fields=(-f "tag_name=$tag" -f "target_commitish=$GITHUB_SHA")
  [ -z "$LATEST_RELEASE" ] || fields+=(-f "previous_tag_name=v$LATEST_RELEASE")
  gh api "repos/$GITHUB_REPOSITORY/releases/generate-notes" "${fields[@]}" --jq .body >"$notes" \
    || fail "Couldn't generate the release notes."
fi

title=${TITLE:-"{tag}"}
title=${title//\{tag\}/$tag}
gh release create "$tag" --target "$GITHUB_SHA" --title "$title" --notes-file "$notes" \
  || fail "Couldn't publish the release."
output is-new true
echo "Published $tag."
