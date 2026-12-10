# Says what a pull request still needs before it can merge, other than an approval.
#
# Input: one object, keyed as merge-check names its answers. `pr` is GitHub's answer to
# merge-check's query. `rules` is the rules in force on the base branch, as
# rules/branches/BASE lists them, and `rulesets` holds each ruleset behind a pull_request
# or required_status_checks rule, by id. `protection` is the base branch's classic
# protection, `collaborators` the people with write access, and `compare` the base
# against the head commit, or null where the rules don't want the branch up to date.
# $repo is owner/repo.
#
# Output: the object merge-check prints.
#
# An answer of {"error": N} stands for an HTTP error with status N, where 0 stands for no
# answer at all. What couldn't be read never counts as met: it goes under `unknown`. Only
# a 404 for the classic protection says that there is none.
#
# rules/branches merges the organization's rulesets and the repository's, so a rule type
# can come more than once. The highest approval count counts, and `never` from any
# ruleset.

def failed: type == "object" and has("error");
def status: if (.error? // 0) == 0 then "no answer" else "HTTP \(.error)" end;
def passed: . == "SUCCESS" or . == "NEUTRAL" or . == "SKIPPED";
def waiting: . == "PENDING" or . == "EXPECTED";
def of($type): map(select(.type == $type));

. as $in
| $in.pr.data.repository as $repository
| $repository.pullRequest as $pr
| $pr.baseRefName as $base
| ($pr.author.login // null) as $author
| ($in.rules | type == "array") as $rules_read
| (if $rules_read then $in.rules else [] end) as $rules
| ($rules | of("pull_request")) as $review_rules
| ($rules | of("required_status_checks")) as $check_rules

# --- What the rules ask for ---
| (if $rules_read then
     {required: ([$review_rules[] | .parameters.required_approving_review_count // 0] | max // 0),
      code_owners: any($review_rules[]; .parameters.require_code_owner_review == true)}
   else {required: null, code_owners: null} end) as $approval

# --- Who else could approve it ---
# GraphQL names a GitHub App without `[bot]`, and the collaborators list with it.
| (if ($in.collaborators | type) == "array" then
     [$in.collaborators[]
      | select(.login != $author and .type != "Bot"
          and ((.login // "") | endswith("[bot]") | not))]
     | length
   else null end) as $others

# --- Whether you may bypass the rules ---
# A ruleset that didn't say, as a string, whether you may is unreadable.
| ([$review_rules[], $check_rules[] | .ruleset_id | numbers] | unique) as $ids
| [$ids[] | {id: ., can: ($in.rulesets[tostring] | .current_user_can_bypass? | strings // null)}]
  as $rulesets
| [$rulesets[].can] as $says
| (if any($says[]; . == "never") then "never"
   elif ($ids | length) == 0 or any($says[]; . == null) then null
   elif any($says[]; . == "pull_requests_only") then "pull_requests_only"
   elif any($says[]; . == "always") then "always"
   else "exempt" end) as $bypass

# --- Required checks ---
# Each [context, app] the rules require, once. A check run reports it when it has the
# context's name and, where the rules name an app, comes from that app. A commit status
# reports it only where they name none. Of the runs of one check, the latest counts: the
# highest id, or the later start where ids tie, or the later in GitHub's list where both
# do. Runs in different workflows, or started by different events, are different checks
# and all count.
| ([$check_rules[] | .parameters.required_status_checks[]? | [.context, .integration_id]]
   | unique) as $required
| ([$pr.statusCheckRollup.contexts.nodes[]?] | to_entries) as $listed
| [$required[] as [$context, $app]
   | ([$listed[]
       | select(.value.__typename == "CheckRun" and .value.name == $context
           and ($app == null or .value.checkSuite.app.databaseId == $app))]
      | group_by([(.value.checkSuite.workflowRun.workflow.name // ""),
                  (.value.checkSuite.workflowRun.event // "")])
      | map(max_by([(.value.databaseId // -1), (.value.startedAt // ""), .key]).value
          | if .status != "COMPLETED" then "running"
            elif .conclusion | passed then "passed" else "failed" end))
     + [if $app == null then $listed[].value else empty end
        | select(.__typename == "StatusContext" and .context == $context)
        | if .state | passed then "passed" elif .state | waiting then "running" else "failed" end]
   | if length == 0 then "the required check `\($context)` hasn't reported"
     elif any(.[]; . == "failed") then "the required check `\($context)` failed"
     elif any(.[]; . == "running") then "the required check `\($context)` is still running"
     else empty end] as $checks

# --- What it needs besides an approval ---
| any($check_rules[]; .parameters.strict_required_status_checks_policy == true) as $strict
| any($review_rules[]; .parameters.required_review_thread_resolution == true) as $threads_rule
| ([$pr.reviewThreads.nodes[]? | select(.isResolved == false)] | length) as $open_threads
| ([if $pr.isDraft == true then "it is a draft" else empty end,
    if $pr.mergeable == "CONFLICTING" then "it conflicts with `\($base)`" else empty end,
    if $strict and ($in.compare | type) == "object" and ($in.compare.behind_by // 0) > 0
    then "it is behind `\($base)`, and the rules want it up to date" else empty end]
   + $checks
   + [$pr.latestOpinionatedReviews.nodes[]? | select(.state == "CHANGES_REQUESTED")
      | "`\(.author.login // "ghost")` asked for changes"]
   + [if ($threads_rule | not) or $open_threads == 0 then empty
      elif $open_threads == 1 then "1 review thread isn't resolved"
      else "\($open_threads) review threads aren't resolved" end]) as $unmet

# --- How a bypass would merge it ---
# The first method the repository allows, every pull_request rule that lists methods
# lists, and, for a merge commit, no linear history rule forbids. A repository that
# doesn't say allows it.
| ([{merge: $repository.mergeCommitAllowed, squash: $repository.squashMergeAllowed,
     rebase: $repository.rebaseMergeAllowed} as $allowed
    | "merge", "squash", "rebase"
    | select($allowed[.] != false)
    | select(. as $m
        | all($review_rules[]; .parameters.allowed_merge_methods // [$m] | index($m) != null))
    | select(. != "merge" or ($rules | of("required_linear_history") | length) == 0)]
  | first) as $method

# --- What it couldn't tell ---
| ["creation", "deletion", "non_fast_forward", "pull_request", "required_status_checks",
   "required_linear_history"] as $known
| ([if $pr.mergeable == "UNKNOWN"
    then "GitHub hasn't worked out yet whether it conflicts with `\($base)`" else empty end,
    if $rules_read then empty
    else "the rules of `\($base)` couldn't be read (\($in.rules | status))" end]
   + ([$rules[].type | select(. as $type | $known | index($type) | not)] | unique
      | map("the rules of `\($base)` have a `\(.)` rule, which merge-check doesn't check"))
   + [$rulesets[] | select(.can == null)
      | "whether you may bypass ruleset \(.id) couldn't be read"]
   + [$in.protection
      | if failed | not
        then "`\($base)` has classic branch protection, which merge-check doesn't read"
        elif .error != 404
        then "whether `\($base)` has classic branch protection couldn't be read (\(status))"
        else empty end]
   + [if $others != null then empty
      else "who else could approve it couldn't be read (\($in.collaborators | status))" end]
   + [if $in.compare | failed
      then "whether it is behind `\($base)` couldn't be read (\($in.compare | status))"
      else empty end]
   + [if $pr.statusCheckRollup.contexts.pageInfo.hasNextPage == true
      then "it has more than 100 checks, and only the first 100 were read" else empty end]
   + [if $threads_rule
         and ($pr.reviewThreads.totalCount // 0) > ([$pr.reviewThreads.nodes[]?] | length)
      then "it has more than 100 review threads, and only the first 100 were read"
      else empty end]
   + [if $method != null then empty
      else "no merge method is left that both the repository and the rules of `\($base)` allow"
      end]) as $unknown

| ($unmet == [] and $unknown == []) as $ready
| {
    number: $pr.number,
    url: $pr.url,
    base: $base,
    head_oid: $pr.headRefOid,
    author: $author,
    approval: $approval,
    other_approvers: $others,
    bypass: $bypass,
    unmet: $unmet,
    unknown: $unknown,
    ready_but_for_approval: $ready,
    bypass_command:
      (if $ready and ($approval.required // 0) >= 1 and $method != null
          and any(["always", "pull_requests_only", "exempt"][]; . == $bypass)
       then "gh pr merge \($pr.number) --repo \($repo) --\($method) --admin"
         + " --match-head-commit \($pr.headRefOid)"
       else null end)
  }
