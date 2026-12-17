# Works out which branches and worktrees can go. branch-cleanup includes this file.
#
# A branch can go when its commits are safe somewhere else: a pull request from it
# merged and it hasn't moved since, or the default branch has all of them. A squash
# merge leaves no trace in git, which is why the pull requests are asked.

def rows: split("\n") | map(select(. != "") | split("\t"));

def protected($default):
  . == $default or . == "main" or . == "dev" or startswith("hotfix/");

# Pull requests whose branch is in this repository, not in a fork.
def mine($repo):
  map(select(((.head.repo.full_name // "") | ascii_downcase) == ($repo | ascii_downcase)));

# Input: a branch as {name, sha, merged}. Output: {ok, why}.
def verdict($open; $merged; $default):
  . as $branch
  | (first($open[] | select(.head.ref == $branch.name)) // null) as $review
  | [$merged[] | select(.head.ref == $branch.name)] as $done
  | (first($done[] | select(.head.sha == $branch.sha)) // null) as $exact
  | if $review != null then {ok: false, why: "pull request #\($review.number) is open"}
    elif $exact != null then {ok: true, why: "pull request #\($exact.number) merged"}
    elif $branch.merged then {ok: true, why: "`\($default)` has all of its commits"}
    elif ($done | length) > 0 then
      {ok: false, why: "it has commits from after pull request #\($done[0].number) merged"}
    else {ok: false, why: "its commits are in no merged pull request"} end;

# $remote, $local, $trees and $ignored are the tab-separated lists branch-cleanup writes.
def report($repo; $default; $open; $closed; $remote; $local; $trees; $ignored):
  ($open | mine($repo)) as $open
  | ($closed | mine($repo) | map(select(.merged_at != null))) as $merged
  | [$trees | rows[] | {
      path: .[0],
      branch: (if .[1] == "" then null else .[1] end),
      sha: .[2],
      prunable: (.[3] == "1"),
      dirty: (.[4] == "1"),
      unread: (.[4] == "2"),
      merged: (.[5] == "1"),
      current: (.[6] == "1"),
      main: (.[7] == "1")
    }] as $all
  # The worktree the command runs in and the clone's own folder are never removed.
  | [$all[] | select(.current or .main)] as $fixed
  | [$all[] | select((.current or .main) | not)] as $spare
  | [$remote | rows[] | {name: .[0], sha: .[1], merged: (.[2] == "1")}
      | select(.name | protected($default) | not)
      | . + {verdict: verdict($open; $merged; $default)}] as $remotes
  | [$local | rows[] | {name: .[0], sha: .[1], merged: (.[2] == "1"), gone: (.[3] == "1")}
      | select(.name | protected($default) | not)
      | . as $branch
      | (first($fixed[] | select(.branch == $branch.name)) // null) as $held
      | (first($spare[] | select(.branch == $branch.name)) // null) as $tree
      | . + {
          worktree: ($tree.path // null),
          # A branch that couldn't go anyway gets that reason, so "checked out" is said
          # only of one that nothing else keeps.
          verdict: (
            verdict($open; $merged; $default) as $verdict
            | if ($verdict.ok | not) then $verdict
              elif $held != null then
                {ok: false, why: (
                  if $held.current and $held.main then "it is checked out here"
                  elif $held.current then
                    "it is checked out in the worktree you are in, \($held.path)"
                  else "it is checked out at \($held.path)" end)}
              elif $tree != null and $tree.unread then
                {ok: false, why: "the state of its worktree at \($tree.path) couldn't be read"}
              elif $tree != null and ($tree.prunable | not) and $tree.dirty then
                {ok: false, why: "its worktree at \($tree.path) has uncommitted changes"}
              else $verdict end)
        }] as $locals
  | [$spare[] | . as $tree
      | . + {verdict: (
          if .prunable then {ok: true, why: "its folder is gone"}
          elif .unread then {ok: false, why: "its state couldn't be read"}
          elif .dirty then {ok: false, why: "it has uncommitted changes"}
          elif .branch == null then
            (if .merged then {ok: true, why: "`\($default)` has all of its commits"}
             else {ok: false, why: "its commits aren't on `\($default)`"} end)
          elif (.branch | protected($default)) then
            {ok: false, why: "it holds `\(.branch)`, which is never deleted"}
          else
            (first($locals[] | select(.name == $tree.branch)) // null) as $branch
            | if $branch == null then {ok: false, why: "its branch couldn't be found"}
              elif $branch.verdict.ok then {ok: true, why: $branch.verdict.why}
              else {ok: false, why: "its branch `\($tree.branch)` stays: \($branch.verdict.why)"} end
          end)}] as $worktrees
  | {
      repo: $repo,
      default_branch: $default,
      remote: [$remotes[] | select(.verdict.ok) | {name, sha, why: .verdict.why}],
      local: [$locals[] | select(.verdict.ok) | {name, sha, why: .verdict.why, gone, worktree}],
      worktrees: [$worktrees[] | select(.verdict.ok) | . as $tree
        | {path, branch, why: .verdict.why,
           ignored: [$ignored | rows[] | select(.[0] == $tree.path) | .[1]]}],
      kept: (
        [$remotes[] | select(.verdict.ok | not) | {where: "remote", name, why: .verdict.why}]
        + [$locals[] | select(.verdict.ok | not) | {where: "local", name, why: .verdict.why}]
        + [$worktrees[] | select(.verdict.ok | not) | {where: "worktree", name: .path, why: .verdict.why}])
    };
