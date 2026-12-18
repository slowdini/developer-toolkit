#!/bin/bash
# publish-release: tags the version that reached the release branch and publishes its
# GitHub release. It does nothing when that version is released already, and fails when
# its tag was made some other way.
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

# Fails the step unless tag $1, which origin has already, is this workflow's own: one
# with a release, at this commit or one before it. Anyone who can push can create a
# tag, and one made before the release merges would otherwise stand in for the release,
# at whatever commit it was put on.
check_tag() {
  local tag=$1 refs commit status error
  refs=$(git ls-remote --tags origin "refs/tags/$tag" "refs/tags/$tag^{}") \
    || fail "Couldn't read $tag from origin."
  # An annotated tag is listed twice, and the line ending in ^{} names its commit.
  commit=$(printf '%s\n' "$refs" | awk -v ref="refs/tags/$tag^{}" '$2 == ref { print $1 }')
  [ -n "$commit" ] \
    || commit=$(printf '%s\n' "$refs" | awk -v ref="refs/tags/$tag" '$2 == ref { print $1 }')
  [[ $commit =~ ^[0-9a-f]{40}$ ]] || fail "Couldn't tell which commit $tag points at."

  if [ "$commit" != "$GITHUB_SHA" ]; then
    status=$(gh api "repos/$GITHUB_REPOSITORY/compare/$commit...$GITHUB_SHA" --jq .status) \
      || fail "Couldn't compare $tag with this commit."
    case $status in
      ahead | identical) ;;
      *)
        fail "$tag points at $commit, which isn't this commit or one before it, so it may hold code that was never reviewed. The tag was made outside this workflow. Check it, delete it and any release it has, and run this job again, or release a higher version."
        ;;
    esac
  fi

  if ! error=$(gh api "repos/$GITHUB_REPOSITORY/releases/tags/$tag" --jq .tag_name 2>&1 >/dev/null); then
    case $error in
      *"(HTTP 404)"*)
        fail "$tag is tagged, at $commit, but has no release. This workflow makes the tag only as it publishes the release, so the tag was made outside it. Check it, delete it, and run this job again."
        ;;
      *) fail "Couldn't read the release of $tag." ;;
    esac
  fi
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
    check_tag "$tag"
    echo "$tag is already released, so there's nothing to release."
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
