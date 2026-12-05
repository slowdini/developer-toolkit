#!/bin/bash
# open-release-pr: raises the version on the working branch and opens the release pull
# request. Merging that pull request is the release.
#
# Reads VERSION, VERSION_COMMAND, BUMP_COMMAND and GH_TOKEN from the environment, and
# BASE and HEAD when the branches aren't main and dev. Runs in a checkout of HEAD that
# can push: one made with the release token, so that the push triggers CI.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=../lib/release.sh
. "$(dirname "${BASH_SOURCE[0]}")/../lib/release.sh"

VERSION=${VERSION:-}
BASE=${BASE:-main}
HEAD=${HEAD:-dev}

valid_version "$VERSION" \
  || fail "The version must be X.Y.Z, with no prefix or suffix. Got: ${VERSION:-nothing}"
branch=$(git rev-parse --abbrev-ref HEAD) || fail "This isn't a git checkout."
[ "$branch" = "$HEAD" ] \
  || fail "The checkout is on $branch. Check out $HEAD before this action."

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

git -c user.name="github-actions[bot]" \
  -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
  commit -q -am "Bump the version to $VERSION" || fail "Couldn't commit the version change."
git push -q origin "HEAD:$HEAD" || fail "Couldn't push the version change to $HEAD."

body="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/release-pr-body.md"
cat >"$body" <<NOTES
$NOTES_PLACEHOLDER
## Release notes

_Replace everything here with the notes for this release. If the marker above is left in, the release uses GitHub's generated notes instead._
NOTES
url=$(gh pr create --base "$BASE" --head "$HEAD" --title "Release v$VERSION" --body-file "$body") \
  || fail "Couldn't open the release pull request. The version change is already on $HEAD."
echo "Opened the release pull request: $url"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "Opened the release pull request: $url" >>"$GITHUB_STEP_SUMMARY"
fi
