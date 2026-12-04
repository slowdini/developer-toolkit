# How repo-apply brings a ruleset up to the baseline. repo-apply includes this file.
#
# A ruleset is changed, not replaced: rules and settings the baseline has no opinion on
# stay as they are.

def admin_role: .actor_type == "RepositoryRole" and .actor_id == 5;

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

# The default branch: pull requests that the owner approves. A required check is added
# only by name, because a check that no workflow reports blocks every pull request.
def to_default($baseline; $checks):
  ($baseline | parameters("pull_request")) as $pull_request
  | .enforcement = "active"
  | reduce ($baseline.rules[] | select(.type != "required_status_checks")) as $rule (.; ensure_rule($rule))
  | with_parameters("pull_request";
      .required_approving_review_count =
        ([.required_approving_review_count // 0, $pull_request.required_approving_review_count] | max)
      | .require_last_push_approval = $pull_request.require_last_push_approval)
  | if ($checks | length) > 0 then
      ensure_rule($baseline.rules[] | select(.type == "required_status_checks")
        | .parameters.required_status_checks = [])
      | with_parameters("required_status_checks";
          .required_status_checks = ((.required_status_checks // []) | add_checks($checks)))
    else . end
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

# What differs between ruleset $old and the input, one line per difference.
def differences($old):
  . as $new
  | [
      (if $old.enforcement != $new.enforcement then "enforcement becomes \($new.enforcement)" else empty end),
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
       else "bypass list: repository admins may bypass the rules" end)
    ];

# Picks the ruleset to change. Input: {list, here, other, name, branch, other_branch,
# forced}, where `here` and `other` are the rules GitHub lists for the two branches.
# Output: {id, name}, with a null id when a ruleset has to be created, or {error}.
def pick:
  . as $in
  | ([$in.here[] | select((.ruleset_source_type // "Repository") == "Repository")
      | .ruleset_id | select(type == "number")] | unique) as $covering
  | ([$in.other[] | .ruleset_id] | unique) as $elsewhere
  | ([$in.list[] | select(.name == $in.name and (.target // "branch") == "branch") | .id]) as $by_name
  | def named($id): first($in.list[] | select(.id == $id) | .name) // "ruleset \($id)";
    (if $in.forced != null then
       if any($in.list[]; .id == $in.forced) then {id: $in.forced}
       else {error: "there is no ruleset \($in.forced) on this repository"} end
     elif ($by_name | length) == 1 then {id: $by_name[0]}
     elif ($covering | length) == 0 then {id: null}
     elif ($covering | length) == 1 then {id: $covering[0]}
     else {error: "more than one ruleset covers `\($in.branch)`: \($covering | map("\"\(named(.))\" (\(.))") | join(", ")). Name the one to bring up to the baseline with --ruleset ID."}
     end) as $picked
  | if $picked.id == null then $picked
    elif ($elsewhere | index($picked.id)) != null then
      {error: "the ruleset \"\(named($picked.id))\" covers `\($in.other_branch)` as well as `\($in.branch)`. The baseline needs a ruleset for each: narrow this one to `\($in.branch)` under Settings, Rules, then run this again."}
    else $picked + {name: named($picked.id)} end;

def contexts: [.rules[]? | select(.type == "required_status_checks") | .parameters.required_status_checks[]?.context];

# Input: the ruleset as GitHub returns it, or null to create one. Output: {create, name,
# body, changes, added_checks}, where an empty `changes` means there is nothing to write.
def plan($baseline; $which; $checks):
  (if . == null then null else body end) as $old
  | (($old // ($baseline | .rules = [] | body))
      | if $which == "main" then to_main($baseline) else to_default($baseline; $checks) end) as $new
  | {
      create: ($old == null),
      name: $new.name,
      body: $new,
      changes: ($new | differences($old // {enforcement: $new.enforcement, bypass_actors: [], rules: []})),
      added_checks: (($new | contexts) - ($old // {} | contexts))
    };
