#!/bin/bash
# Shared by the release actions. Source it; don't run it.
#
# The functions that read something set a variable instead of printing, and are called
# as plain statements. A function that fails inside $(...) would end only the subshell,
# and its error would land in the variable instead of the log.

# Ends the step with an error that GitHub shows on the run and on the pull request.
fail() {
  echo "::error::$*"
  exit 1
}

valid_version() { [[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; }

# True when version $1 is greater than version $2. Both are X.Y.Z, and each part is
# compared as a number, so 1.10.0 is greater than 1.9.0.
version_gt() {
  local IFS=. a b i
  # shellcheck disable=SC2206 # split on the dots
  a=($1) b=($2)
  for i in 0 1 2; do
    if [ "${a[i]}" -gt "${b[i]}" ]; then return 0; fi
    if [ "${a[i]}" -lt "${b[i]}" ]; then return 1; fi
  done
  return 1
}

# Sets CURRENT_VERSION to what the workflow's version command prints for the checked-out
# code, and fails the step when that isn't X.Y.Z.
read_version() {
  CURRENT_VERSION=$(bash -c "$VERSION_COMMAND") \
    || fail "The version command failed: $VERSION_COMMAND"
  valid_version "$CURRENT_VERSION" \
    || fail "The version must be X.Y.Z, and the version command gave: ${CURRENT_VERSION:-nothing}"
}

# Sets LATEST_RELEASE to the highest version tagged on origin, without its v, or to
# nothing when there is no release yet. It asks origin, because a checkout in CI is
# shallow and has no tags. Only vX.Y.Z counts: a moving tag like v1 is not a release.
read_latest_release() {
  local tags tag version
  tags=$(git ls-remote --tags --refs origin 'refs/tags/v*') \
    || fail "Couldn't read the tags from origin."
  LATEST_RELEASE=""
  while read -r _ tag; do
    version=${tag#refs/tags/v}
    valid_version "$version" || continue
    if [ -z "$LATEST_RELEASE" ] || version_gt "$version" "$LATEST_RELEASE"; then
      LATEST_RELEASE=$version
    fi
  done <<<"$tags"
}

# The marker open-release-pr puts in a release pull request's body. While it is there,
# nobody has written the release notes.
NOTES_PLACEHOLDER='<!-- release-notes:todo -->'

# True when the pull request body on stdin still holds the placeholder. The second
# phrase is the placeholder of release workflows from before the marker.
is_placeholder() {
  grep -qF -e "$NOTES_PLACEHOLDER" -e 'Replace this paragraph'
}
