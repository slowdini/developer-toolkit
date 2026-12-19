# Says what one look at a pull request means.
#
# Input: GitHub's answer to pr-watch's query. $after is a time or "", and $ignore holds
# the events to leave out, separated by spaces. $quiet_checks holds the names of the
# quiet checks, and $quiet_logins the logins whose conversation comments are quiet.
# $behind_by is the number of commits of its base that the head lacks, or null when
# pr-watch compared nothing or couldn't read the comparison. $sync_behind says when a
# branch that is behind is reported as `behind`: always, approved (only once a person
# approved) or never. $on holds the events that are only reported when asked for,
# separated by spaces: checks-passed.
#
# Output: the report pr-watch prints. Its `event` is null while there is nothing to do.
# Its `comments` lists the new reviews and comments, whatever the event, and is empty
# when there are none. Nothing comes out when the answer doesn't hold a pull request.
#
# Times are compared as text: GitHub prints every one as YYYY-MM-DDTHH:MM:SSZ, which
# sorts the way time runs.

def newest: map(select(. != null)) | max;
def by: .author.login // "";
def from_bot: (.author.__typename // "") == "Bot";
def passed: . == "SUCCESS" or . == "NEUTRAL" or . == "SKIPPED";
def waiting: . == "PENDING" or . == "EXPECTED";
# A login as it is compared: GraphQL gives a bot's without [bot], and people write it with.
def plain: ascii_downcase | sub("\\[bot\\]$"; "");
# What to add to an entry of the report that is quiet when q holds. The report never says
# that an entry isn't quiet, so a report with nothing quiet reads as it did before.
def mark(q): if q then {quiet: true} else {} end;

(.data.repository.pullRequest | objects) as $pr
| ($ignore | split(" ")) as $ignored
| ($quiet_logins | map(plain)) as $quiet_by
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
# A person approved the pull request: GitHub counts it approved, or at least one reviewer
# who is neither a bot nor its author has an approval as their latest review that approves,
# requests changes or is dismissed. A plain comment doesn't undo an approval, and a review
# bot's approval never counts.
| ($pr.reviewDecision == "APPROVED"
   or ([$reviews[]
        | select((.state == "APPROVED" or .state == "CHANGES_REQUESTED" or .state == "DISMISSED")
                 and (from_bot | not) and by != $author)]
       | group_by(by) | map(max_by(.submittedAt))
       | any(.[]; .state == "APPROVED"))) as $person_approved

# --- Comments ---
# Every review that says something, and every comment on the pull request, from anyone
# but its author. An approval says it is done, and answers what its reviewer said before
# it, unless it carries line comments: then it is a comment itself, and its body doesn't
# matter. A later approval of the same reviewer answers it. A dismissed review no longer
# counts. A request for changes that is left out with --ignore isn't brought back as a
# comment. A conversation comment from a quiet login is quiet: it is listed, but it
# doesn't end the watch. That login's reviews aren't quiet. The new ones are in every
# report, whichever event it has: only `commented` is about them, but a report of another
# event doesn't hide them.
| [$reviews[] | select(.state == "APPROVED")] as $approvals
| ($ignored | index("changes-requested") != null) as $no_requests
| ([$reviews[] | select(by != $author and .state != "DISMISSED")
    | select(.state != "APPROVED" or (.comments.totalCount // 0) > 0)
    | select(($no_requests and .state == "CHANGES_REQUESTED") | not)
    | {author: by, is_bot: from_bot, at: .submittedAt}]
   + [$pr.comments.nodes[]? | select(by != $author) | (by | plain) as $who
    | {author: by, is_bot: from_bot, at: .createdAt} + mark(any($quiet_by[]; . == $who))]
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
#
# A quiet check is one that nothing requires and that has one of the quiet names, whole.
# It is listed as failed or pending, but it neither ends the watch nor holds back an
# approval, nor is it one of the checks that passed.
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
     + {required: (.isRequired == true)}
   | .quiet = ((.required | not) and (.name as $name | any($quiet_checks[]; . == $name)))]
  as $checks
| [$checks[] | select(.done | not) | .name] as $pending
| [$checks[] | select(.done and (.conclusion | passed | not))
   | {name, conclusion, required} + mark(.quiet)] as $failed
# With more checks than the one page read here, GitHub's own summary of them decides.
# That summary can still count a run that a later run replaced, and it can't leave a
# quiet check out.
| ($rollup.contexts.pageInfo.hasNextPage == true) as $more
| (if $more then ($rollup.state | waiting)
   else any($checks[]; (.done or .quiet) | not) end) as $running
| (if $more then ($rollup.state == "FAILURE" or $rollup.state == "ERROR")
   else any($failed[]; .quiet | not) end) as $failing
# The checks have finished without a failure: at least one that isn't quiet ran, none of
# them is still running, and none failed. With more checks than one page, GitHub's own
# summary says so.
| (if $more then $rollup.state == "SUCCESS"
   else any($checks[]; .quiet | not) and ($running | not) and ($failing | not) end)
  as $checks_passed

# --- The base branch ---
# Its own checks, on the commit it is at, from the runs a push started: a scheduled run,
# or the release pull request's run on that commit, says nothing about whether a merge
# broke the branch. While one of them has failed, a failure of the pull request's checks
# is `base-failed`: the base may fail the same way, and then the failure isn't the pull
# request's. GitHub's summary of the base's checks already shows only the latest attempt
# of a run that ran again.
| [$pr.baseRef.target.statusCheckRollup.contexts.nodes[]?
   | select(.checkSuite.workflowRun.event == "push")
   | {name, run_id: .checkSuite.workflowRun.databaseId,
      done: (.status == "COMPLETED"), conclusion: (.conclusion // "")}] as $base_checks
| [$base_checks[] | select(.done and (.conclusion | passed | not)) | {name, run_id}]
  as $base_failed
| [$base_checks[] | select(.done | not) | {name, run_id}] as $base_pending
| ($failing and (($running | not) or any($failed[]; .required))) as $checks_failed

| (if $pr.state == "MERGED" then "merged"
   elif $pr.state == "CLOSED" then "closed"
   elif $requested and ($ignored | index("changes-requested") | not) then "changes-requested"
   elif $pr.mergeable == "CONFLICTING" and ($ignored | index("conflict") | not) then "conflict"
   elif $pr.mergeStateStatus == "BEHIND" and ($ignored | index("behind") | not)
     and $behind_by != 0 and $sync_behind != "never"
     and ($sync_behind != "approved" or $person_approved) then "behind"
   elif $checks_failed and ($base_failed | length) > 0 and ($ignored | index("base-failed") | not)
     and ($ignored | index("checks-failed") | not) then "base-failed"
   elif $checks_failed and ($base_failed | length) == 0
     and ($ignored | index("checks-failed") | not) then "checks-failed"
   elif any($new_comments[]; .quiet | not)
     and ($ignored | index("commented") | not) then "commented"
   elif $pr.reviewDecision == "APPROVED" and ($running | not) then "approved"
   elif ($on | split(" ") | index("checks-passed")) != null and $checks_passed then "checks-passed"
   else null end) as $event
| {
    event: $event,
    number: $pr.number,
    url: $pr.url,
    head_oid: $pr.headRefOid,
    is_draft: ($pr.isDraft == true),
    review_decision: ($pr.reviewDecision // ""),
    merge_state: ($pr.mergeStateStatus // ""),
    behind_by: $behind_by,
    auto_merge: ($pr.autoMergeRequest != null),
    comments_through: $comments_through,
    review: (if $event == "changes-requested"
      then {author: ($request | by), submitted_at: $request.submittedAt} else null end),
    comments: $new_comments,
    checks: {failed: $failed, pending: $pending},
    base: {oid: ($pr.baseRef.target.oid // null), failed: $base_failed, pending: $base_pending}
  }
