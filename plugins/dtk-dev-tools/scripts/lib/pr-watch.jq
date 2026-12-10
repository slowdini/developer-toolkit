# Says what one look at a pull request means.
#
# Input: GitHub's answer to pr-watch's query. $after is a time or "", and $ignore holds
# the events to leave out, separated by spaces.
#
# Output: the report pr-watch prints. Its `event` is null while there is nothing to do.
# Nothing comes out when the answer doesn't hold a pull request.
#
# Times are compared as text: GitHub prints every one as YYYY-MM-DDTHH:MM:SSZ, which
# sorts the way time runs.

def newest: map(select(. != null)) | max;
def by: .author.login // "";
def from_bot: (.author.__typename // "") == "Bot";
def passed: . == "SUCCESS" or . == "NEUTRAL" or . == "SKIPPED";
def waiting: . == "PENDING" or . == "EXPECTED";

(.data.repository.pullRequest | objects) as $pr
| ($ignore | split(" ")) as $ignored
| ($pr.author.login // "") as $author

# --- Reviews ---
# A review that isn't submitted yet has no time. It shows here only because the script
# reads as the person who is writing it.
| [$pr.reviews.nodes[]? | select(.submittedAt != null and .state != "PENDING")] as $reviews
| ([$reviews[] | select(by != $author) | .submittedAt] | newest) as $through
| ([($reviews[] | select(by == $author) | .submittedAt),
    ($pr.comments.nodes[]? | select(by == $author) | .createdAt)] | newest // "") as $answered
# The request GitHub counts: the newest review of someone who may write to the
# repository, when it asks for changes. The plain list of reviews stands in when GitHub
# names none.
| ([$pr.latestOpinionatedReviews.nodes[]?
    | select(.state == "CHANGES_REQUESTED" and .submittedAt != null)]
   | if length > 0 then .
     else [$reviews[] | select(.state == "CHANGES_REQUESTED" and by != $author)] end
   | max_by(.submittedAt)) as $request
| (if $after != "" then $after else $answered end) as $since
| ($pr.reviewDecision == "CHANGES_REQUESTED" and $request != null
   and $request.submittedAt > $since) as $requested

# --- Comments ---
# Every review that says something, and every comment on the pull request, from anyone
# but its author. An approval says it is done, and answers what its reviewer said before
# it, unless it carries line comments: then it is a comment itself, and its body doesn't
# matter. A later approval of the same reviewer answers it. A dismissed review no longer
# counts. A request for changes that is left out with --ignore isn't brought back as a
# comment.
| [$reviews[] | select(.state == "APPROVED")] as $approvals
| ($ignored | index("changes-requested") != null) as $no_requests
| ([$reviews[] | select(by != $author and .state != "DISMISSED")
    | select(.state != "APPROVED" or (.comments.totalCount // 0) > 0)
    | select(($no_requests and .state == "CHANGES_REQUESTED") | not)
    | {author: by, is_bot: from_bot, at: .submittedAt}]
   + [$pr.comments.nodes[]? | select(by != $author)
    | {author: by, is_bot: from_bot, at: .createdAt}]
   | map(select(. as $c | any($approvals[]; by == $c.author and .submittedAt > $c.at) | not))
   | sort_by(.at)) as $comments_all
| ([$through, ($pr.comments.nodes[]? | select(by != $author) | .createdAt)] | newest)
  as $comments_through
| [$comments_all[] | select(.at > $since)] as $new_comments

# --- Checks ---
# A check that ran again on the same commit, as when the pull request went from draft to
# ready, comes in once per run, and only its latest run counts. Check runs with the same
# name, workflow and event are runs of one check. The later has the higher id, or the
# later start where ids are missing, or comes later in GitHub's list where both are.
# Commit statuses come once per context already. The survivors keep GitHub's order.
| $pr.statusCheckRollup as $rollup
| ([$rollup.contexts.nodes[]?] | to_entries) as $listed
| ([$listed[] | select(.value.__typename != "CheckRun")]
   + ([$listed[] | select(.value.__typename == "CheckRun")]
      | group_by([.value.name,
                  (.value.checkSuite.workflowRun.workflow.name // ""),
                  (.value.checkSuite.workflowRun.event // "")])
      | map(max_by([(.value.databaseId // -1), (.value.startedAt // ""), .key])))
   | sort_by(.key) | map(.value)) as $latest
| [$latest[]
   | if .__typename == "StatusContext"
     then {name: .context, done: (.state | waiting | not), conclusion: .state}
     else {name, done: (.status == "COMPLETED"), conclusion: (.conclusion // "")} end
     + {required: (.isRequired == true)}] as $checks
| [$checks[] | select(.done | not) | .name] as $pending
| [$checks[] | select(.done and (.conclusion | passed | not)) | {name, conclusion, required}] as $failed
# With more checks than the one page read here, GitHub's own summary of them decides.
# That summary can still count a run that a later run replaced.
| ($rollup.contexts.pageInfo.hasNextPage == true) as $more
| (if $more then ($rollup.state | waiting) else ($pending | length) > 0 end) as $running
| (if $more then ($rollup.state == "FAILURE" or $rollup.state == "ERROR")
   else ($failed | length) > 0 end) as $failing

| (if $pr.state == "MERGED" then "merged"
   elif $pr.state == "CLOSED" then "closed"
   elif $requested and ($ignored | index("changes-requested") | not) then "changes-requested"
   elif $pr.mergeable == "CONFLICTING" and ($ignored | index("conflict") | not) then "conflict"
   elif $pr.mergeStateStatus == "BEHIND" and ($ignored | index("behind") | not) then "behind"
   elif $failing and (($running | not) or any($failed[]; .required))
     and ($ignored | index("checks-failed") | not) then "checks-failed"
   elif ($new_comments | length) > 0
     and ($ignored | index("commented") | not) then "commented"
   elif $pr.reviewDecision == "APPROVED" and ($running | not) then "approved"
   else null end) as $event
| {
    event: $event,
    number: $pr.number,
    url: $pr.url,
    head_oid: $pr.headRefOid,
    is_draft: ($pr.isDraft == true),
    review_decision: ($pr.reviewDecision // ""),
    merge_state: ($pr.mergeStateStatus // ""),
    auto_merge: ($pr.autoMergeRequest != null),
    comments_through: $comments_through,
    review: (if $event == "changes-requested"
      then {author: ($request | by), submitted_at: $request.submittedAt} else null end),
    comments: (if $event == "commented" then $new_comments else null end),
    checks: {failed: $failed, pending: $pending}
  }
