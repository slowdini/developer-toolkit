#!/bin/bash
# open-release-pr: raises the version on the working branch and opens the release pull
# request. Merging that pull request is the release.
#
# Reads VERSION, VERSION_COMMAND, BUMP_COMMAND and GH_TOKEN from the environment, BASE
# and HEAD when the branches aren't main and dev, BODY_FILE when the repository has
# its own outline for the pull request's body, and COMMIT_MESSAGE when its commits have
# a form of their own. Runs in a checkout of HEAD that can push: one made with the
# release token, so that the push triggers CI.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=../lib/release.sh
. "$(dirname "${BASH_SOURCE[0]}")/../lib/release.sh"

VERSION=${VERSION:-}
BASE=${BASE:-main}
HEAD=${HEAD:-dev}
BODY_FILE=${BODY_FILE:-}
COMMIT_MESSAGE=${COMMIT_MESSAGE:-"Bump the version to {version}"}

valid_version "$VERSION" \
  || fail "The version must be X.Y.Z, with no prefix or suffix. Got: ${VERSION:-nothing}"
branch=$(git rev-parse --abbrev-ref HEAD) || fail "This isn't a git checkout."
[ "$branch" = "$HEAD" ] \
  || fail "The checkout is on $branch. Check out $HEAD before this action."
# Checked here, because once the version is pushed a missing file would leave the
# change on the branch with no pull request.
[ -z "$BODY_FILE" ] || { [ -f "$BODY_FILE" ] && [ -r "$BODY_FILE" ]; } \
  || fail "The body file isn't in the checkout: $BODY_FILE"

open=$(gh pr list --base "$BASE" --head "$HEAD" --state open --json url --jq '.[0].url // ""') \
  || fail "Couldn't list the open pull requests."
[ -z "$open" ] || fail "A release pull request is already open: $open. Merge or close it first."

read_version
read_latest_release
for other in "$CURRENT_VERSION" "$LATEST_RELEASE"; do
  [ -n "$other" ] || continue
  version_gt "$VERSION" "$other" \
    || fail "The new version ($VERSION) must be greater than the current version ($CURRENT_VERSION) and the latest release (${LATEST_RELEASE:+v}${LATEST_RELEASE:-none})."
done
before=$CURRENT_VERSION

# -e ends a bump command of several lines at the first line that fails. Without it the
# last line alone decides, and a half-done bump is committed.
VERSION="$VERSION" bash -e -c "$BUMP_COMMAND" || fail "The bump command failed: $BUMP_COMMAND"
read_version
[ "$CURRENT_VERSION" = "$VERSION" ] \
  || fail "The bump command left the version at $CURRENT_VERSION, not $VERSION: $BUMP_COMMAND"
echo "Raised the version from $before to $VERSION."
git diff --stat

message=${COMMIT_MESSAGE//\{version\}/$VERSION}
git -c user.name="github-actions[bot]" \
  -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
  commit -q -am "$message" || fail "Couldn't commit the version change."
git push -q origin "HEAD:$HEAD" || fail "Couldn't push the version change to $HEAD."

# The marker is what tells publish-release that nobody has written the notes, so a body
# of the repository's own gets it too.
body="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/release-pr-body.md"
if [ -z "$BODY_FILE" ]; then
  cat >"$body" <<NOTES
$NOTES_PLACEHOLDER
## Release notes

_Replace everything here with the notes for this release. If the marker above is left in, the release uses GitHub's generated notes instead._
NOTES
elif grep -qF -e "$NOTES_PLACEHOLDER" "$BODY_FILE"; then
  cat "$BODY_FILE" >"$body"
else
  {
    echo "$NOTES_PLACEHOLDER"
    cat "$BODY_FILE"
  } >"$body"
fi
url=$(gh pr create --base "$BASE" --head "$HEAD" --title "Release v$VERSION" --body-file "$body") \
  || fail "Couldn't open the release pull request. The version change is already on $HEAD."
echo "Opened the release pull request: $url"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "Opened the release pull request: $url" >>"$GITHUB_STEP_SUMMARY"
fi
