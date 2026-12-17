# How repo-apply brings a ruleset up to the baseline, and which entries of a bypass list
# it and repo-audit accept on the branch releases go to. Both include this file.
#
# A ruleset is changed, not replaced: rules and settings the baseline has no opinion on
# stay as they are.

def admin_role: .actor_type == "RepositoryRole" and .actor_id == 5;

# Whether an entry of a bypass list is open to anyone who can push: the write role, a
# deploy key, or an app, which is what a bot and GitHub Actions are.
def open_to_writers:
  .actor_type == "Integration" or .actor_type == "DeployKey"
  or (.actor_type == "RepositoryRole" and .actor_id == 4);

def actor_name:
  if .actor_type == "Integration" then "app \(.actor_id)"
  elif .actor_type == "DeployKey" then "deploy keys"
  elif .actor_type == "RepositoryRole" and .actor_id == 4 then "the write role"
  else "\(.actor_type) \(.actor_id)" end;

# Whether a ruleset says who may update a branch and nothing else. Its bypass list is
# then the list of who may, and the checks stay in a ruleset that nobody may bypass.
def updates_only: ([.rules[]?.type] | unique) == ["update"];

# The parts of a ruleset that GitHub takes back when it is created or updated.
def body:
  {
    name, target, enforcement, conditions,
    bypass_actors: (.bypass_actors // []),
    rules: [.rules[]? | {type} + (if .parameters != null then {parameters} else {} end)]
  };

def parameters($type): first(.rules[] | select(.type == $type) | .parameters) // {};
def ensure_rule($rule): if any(.rules[]; .type == $rule.type) then . else .rules += [$rule] end;
def with_parameters($type; change):
  .rules |= map(if .type == $type then .parameters = ((.parameters // {}) | change) else . end);

# 15368 is GitHub Actions, so only a workflow run can satisfy the check.
def add_checks($names):
  reduce $names[] as $name (.;
    if any(.[]; .context == $name) then . else . + [{context: $name, integration_id: 15368}] end);

# The default branch: pull requests that someone approves, or with $approvals 0, pull
# requests that nobody has to approve. A required check is added only by name, because
# a check that no workflow reports blocks every pull request.
#
# Branches needn't be up to date. Where they must be, a pull request needs a push
# whenever another one merges first, and with a new approval required after each push,
# the reviewer approves it again every time.
def to_default($baseline; $checks; $approvals):
  ($baseline | parameters("pull_request")) as $pull_request
  | ($baseline | parameters("required_status_checks")) as $status_checks
  | .enforcement = "active"
  | reduce ($baseline.rules[] | select(.type != "required_status_checks")) as $rule (.; ensure_rule($rule))
  | with_parameters("pull_request";
      if $approvals == 0 then
        .required_approving_review_count = 0 | .require_last_push_approval = false
      else
        .required_approving_review_count =
          ([.required_approving_review_count // 0, $pull_request.required_approving_review_count] | max)
        | .require_last_push_approval = $pull_request.require_last_push_approval
      end)
  | if ($checks | length) > 0 then
      ensure_rule($baseline.rules[] | select(.type == "required_status_checks")
        | .parameters.required_status_checks = [])
      | with_parameters("required_status_checks";
          .required_status_checks = ((.required_status_checks // []) | add_checks($checks)))
    else . end
  | with_parameters("required_status_checks";
      .strict_required_status_checks_policy = $status_checks.strict_required_status_checks_policy)
  | .bypass_actors |= (
      if any(.[]; admin_role) then map(if admin_role then .bypass_mode = "always" else . end)
      else . + [$baseline.bypass_actors[] | select(admin_role)] end);

# main: release pull requests only, merged with a merge commit, with no way around the checks.
def to_main($baseline):
  ($baseline | parameters("pull_request")) as $pull_request
  | ($baseline | parameters("required_status_checks")) as $checks
  | .enforcement = "active"
  | reduce $baseline.rules[] as $rule (.; ensure_rule($rule))
  | with_parameters("pull_request";
      .required_approving_review_count = $pull_request.required_approving_review_count
      | .require_last_push_approval = $pull_request.require_last_push_approval
      | .allowed_merge_methods = $pull_request.allowed_merge_methods)
  | with_parameters("required_status_checks";
      .strict_required_status_checks_policy = $checks.strict_required_status_checks_policy
      | .required_status_checks =
          ((.required_status_checks // []) | add_checks([$checks.required_status_checks[].context])))
  | .bypass_actors = $baseline.bypass_actors;

# Who may update main: repository admins, and whoever else the owner put there that isn't
# open to anyone with write access. An exempt admin merges as usual. One who is there as
# "always" has to bypass the rules for each release.
def to_main_updates($baseline):
  .enforcement = "active"
  | reduce $baseline.rules[] as $rule (.; ensure_rule($rule))
  | .bypass_actors |= (
      map(select(open_to_writers | not))
      | if any(.[]; admin_role) then map(if admin_role then .bypass_mode = "exempt" else . end)
        else . + $baseline.bypass_actors end);

def contexts: [.rules[]? | select(.type == "required_status_checks") | .parameters.required_status_checks[]?.context];

# What differs between ruleset $old and the input, one line per difference.
def differences($old):
  . as $new
  | [
      (if $old.enforcement == $new.enforcement then empty
       else
         "enforcement becomes \($new.enforcement)"
         + (if ($old.rules | length) == 0 then ""
            else ", which puts the rules it already has into force"
              + (($old | contexts) as $checks
                 | if ($checks | length) == 0 then ""
                   else ", among them the required checks \($checks | map("`\(.)`") | join(", "))" end)
            end)
       end),
      ($new.rules[] | . as $rule
        | (first($old.rules[] | select(.type == $rule.type)) // null) as $was
        | if $was == null then
            "adds the rule \($rule.type)" + (if $rule.parameters then ": \($rule.parameters | tojson)" else "" end)
          else
            ($rule.parameters // {} | to_entries[]
              | select(($was.parameters // {})[.key] != .value)
              | "\($rule.type): \(.key) becomes \(.value | tojson)")
          end),
      (if $old.bypass_actors == $new.bypass_actors then empty
       elif ($new.bypass_actors | length) == 0 then "bypass list: emptied, so nobody can skip the rules"
       elif $new | updates_only then
         ([$new.bypass_actors[] | select(admin_role | not) | actor_name] | join(", ")) as $kept
         | ([$old.bypass_actors[]? | select(open_to_writers) | actor_name] | join(", ")) as $off
         | "bypass list: repository admins are exempt, so "
           + (if $kept == "" then "only they can merge." else "they can merge. Still on it: \($kept)." end)
           + (if $off == "" then "" else " Taken off: \($off)." end)
       else "bypass list: repository admins may bypass the rules" end)
    ];

# The rules of a ruleset for main that no release pull request could pass once the
# bypass list is empty.
def release_blockers:
  [
    (.rules[] | select(.type == "required_linear_history")
      | "required_linear_history, which rules out the merge commit a release is"),
    (.rules[] | select(.type == "update")
      | "update, which lets only those who may bypass the rules change the branch, and which repo-apply ruleset main-updates puts in a ruleset of its own"),
    (.rules[] | select(.type == "pull_request" and .parameters.require_code_owner_review == true)
      | "require_code_owner_review, a review the owner can't give on a release pull request of their own")
  ];

# Whether a ruleset's conditions name $branch. Patterns aren't worked out: for a ruleset
# that is in force, GitHub's own list of the rules on a branch says more.
def covers($branch; $default):
  (.conditions.ref_name.include // []) as $include
  | (.conditions.ref_name.exclude // []) as $exclude
  | (["refs/heads/\($branch)"] + (if $branch == $default then ["~DEFAULT_BRANCH"] else [] end)) as $names
  | (($include | index("~ALL")) != null or any($names[]; . as $name | $include | index($name) != null))
    and all($names[]; . as $name | $exclude | index($name) == null);

# Whether a ruleset's conditions name a single branch and nothing else.
def one_branch:
  (.conditions.ref_name.include // []) as $include
  | ($include | length) == 1
    and ($include[0] == "~DEFAULT_BRANCH" or ($include[0] | test("^refs/heads/[^*?\\[]+$")));

# Picks the ruleset to change. Input: {list, details, here, other, name, which, branch,
# other_branch, default_branch, forced}. `list` is the repository's rulesets and
# `details` each of them in full, by id; `here` and `other` are the rules GitHub lists
# for the two branches. `which` is the piece: main-updates takes only a ruleset that says
# who may update the branch and nothing else, and the other pieces take only the rest.
# Output: {id, name}, with a null id when a ruleset has to be created, or {error}.
def pick:
  . as $in
  | [$in.list[] | select((.target // "branch") == "branch") | .id] as $ours
  | def named($id): first($in.list[] | select(.id == $id) | .name) // "ruleset \($id)";
    # The repository's own rulesets among those behind a list of rules. A ruleset of the
    # organization isn't in `list`, and repo-apply never changes one.
    def behind($rules):
      [$rules[] | .ruleset_id | select(type == "number")] | unique
      | map(select(. as $id | $ours | index($id) != null));
    # Whether ruleset $id applies to a branch: what GitHub says for one that is in
    # force, its conditions for one that is switched off.
    def applies($id; $rules; $branch):
      $in.details[$id | tostring] as $ruleset
      | if $ruleset.enforcement == "active" then (behind($rules) | index($id)) != null
        else ($ruleset // {}) | covers($branch; $in.default_branch) end;
    def fits($id): ($in.details[$id | tostring] // {} | updates_only) == ($in.which == "main-updates");
    def misfit($id):
      if $in.which == "main-updates"
      then "the ruleset \"\(named($id))\" has other rules than the one on who may update `\($in.branch)`, and repository admins would be exempt from those too."
      else "the ruleset \"\(named($id))\" only says who may update `\($in.branch)`, and that list has to stay apart from the other rules." end;
    (behind($in.here) | map(select(fits(.)))) as $covering
  | [$in.list[] | select(.name == $in.name and (.target // "branch") == "branch") | .id] as $by_name
  | (if $in.forced != null then
       if any($in.list[]; .id == $in.forced) | not then
         {error: "there is no ruleset \($in.forced) on this repository"}
       elif ($ours | index($in.forced)) == null then
         {error: "ruleset \($in.forced), \"\(named($in.forced))\", is for tags, not branches"}
       elif applies($in.forced; $in.here; $in.branch) | not then
         {error: "ruleset \($in.forced), \"\(named($in.forced))\", doesn't cover `\($in.branch)`. --ruleset takes one that does."}
       elif fits($in.forced) | not then
         {error: "\(misfit($in.forced)) Name another one with --ruleset, or leave it out."}
       else {id: $in.forced} end
     elif ($covering | length) > 1 then
       {error: "more than one ruleset covers `\($in.branch)`: \($covering | map("\"\(named(.))\" (\(.))") | join(", ")). Name the one to bring up to the baseline with --ruleset ID."}
     elif ($covering | length) == 1 then {id: $covering[0]}
     elif ($by_name | length) == 0 then {id: null}
     elif applies($by_name[0]; $in.here; $in.branch) then
       if fits($by_name[0]) then {id: $by_name[0]}
       else {error: "\(misfit($by_name[0])) Rename it under Settings, Rules, so that a new one can take the name, then run this again."} end
     else
       {error: "there already is a ruleset named \"\($in.name)\", and it doesn't cover `\($in.branch)`. Rename it under Settings, Rules, so that a new one can take the name, then run this again."}
     end) as $picked
  | if $picked.id == null then $picked
    elif $in.other_branch != $in.branch and applies($picked.id; $in.other; $in.other_branch) then
      {error: "the ruleset \"\(named($picked.id))\" covers `\($in.other_branch)` as well as `\($in.branch)`. The baseline needs a ruleset for each: change which branches this one covers under Settings, Rules, so that it leaves out one of the two, then run this again."}
    else $picked + {name: named($picked.id)} end;

# Input: the ruleset as GitHub returns it, or null to create one. Output: {create, name,
# body, changes, added_checks, blockers}, where an empty `changes` means there is
# nothing to write and a `blockers` entry is a reason not to write.
def plan($baseline; $which; $checks; $approvals):
  (if . == null then null else body end) as $old
  | (($old // ($baseline | .rules = [] | body))
      | if $which == "main" then to_main($baseline)
        elif $which == "main-updates" then to_main_updates($baseline)
        else to_default($baseline; $checks; $approvals) end) as $new
  | {
      create: ($old == null),
      name: $new.name,
      body: $new,
      changes: (
        ($new | differences($old // {enforcement: $new.enforcement, bypass_actors: [], rules: []})) as $changes
        | if $old == null or ($changes | length) == 0 or ($old | one_branch) then $changes
          else $changes + ["these changes apply to every branch this ruleset covers: \($old.conditions.ref_name.include // [] | join(", "))"]
          end),
      added_checks: (($new | contexts) - ($old // {} | contexts)),
      blockers: (if $which == "main" then ($new | release_blockers) else [] end)
    };
