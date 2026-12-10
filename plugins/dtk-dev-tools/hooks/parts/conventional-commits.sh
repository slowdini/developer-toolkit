# shellcheck shell=bash
# The session-start hook's part for commit messages. The hook sources this file.

# conventional_commits_context CWD
#
# Where most of the last 20 commits that aren't merges follow Conventional Commits,
# prints that the agent's should too. The types are the usual ones, so that an area
# before a colon ("parser: ...") doesn't count as one. Only fixed text is printed: a
# commit's subject can hold anything, and the hook puts the text into JSON as it is.
conventional_commits_context() {
  local cwd=$1 subject total=0 matching=0
  local header='^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^()]+\))?!?: '
  while IFS= read -r subject; do
    total=$((total + 1))
    if [[ $subject =~ $header ]]; then matching=$((matching + 1)); fi
  done < <(git -C "$cwd" log --no-merges -n 20 --format=%s 2>/dev/null)
  [ $((matching * 2)) -gt "$total" ] || return 0
  printf '%s' "Recent commits here follow Conventional Commits, so write yours as \`type: summary\` too."
}
