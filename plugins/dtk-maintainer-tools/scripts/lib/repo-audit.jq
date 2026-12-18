# Turns what repo-audit read from GitHub into findings.
#
# Input: one object, keyed as repo-audit names its answers. An answer of {"error": N}
# stands for an HTTP error with status N. `approvals` is how many approvals a pull
# request into the default branch should need: 1, or 0 where nobody approves.
#
# Each finding is {layer, id, ok, summary, fix}. `ok` is true, false, or null when it
# couldn't be told from here. `fix` is set only when `ok` is false: a repo-apply
# command, "file" for a change that goes through a pull request, or "manual: ...".
#
# An answer that couldn't be read never counts as "off" or "missing". Only a 404, or a
# 403 for the rulesets, says that something isn't there.

include "workflows";
include "rulesets";

def failed: type == "object" and has("error");
def missing: failed and .error == 404;
def unread: failed and (missing | not);
def of($type): map(select(.type == $type));
def contexts: [of("required_status_checks")[] | .parameters.required_status_checks[]?.context];
# The required checks that GitHub Actions has to report, or that anything may report.
# 15368 is GitHub Actions; a check tied to another service isn't a workflow's to report.
def action_contexts:
  [of("required_status_checks")[] | .parameters.required_status_checks[]?
    | select((.integration_id // 15368) == 15368) | .context];
def finding($layer; $id; $ok; $summary; $fix):
  {layer: $layer, id: $id, ok: $ok, summary: $summary, fix: (if $ok == false then $fix else null end)};
def listed: map("`\(.)`") | join(", ");

. as $in
| $in.repo as $repo
| $in.name as $name
| ($in.approvals // 1) as $approvals
| ($approvals == 0) as $nobody
  # Fixes for the default branch keep the approval count the audit was run for.
| (if $nobody then " --approvals 0" else "" end) as $keep
| $repo.default_branch as $default
| ($repo.private == true) as $private
# GitHub answers 403 for the rulesets of a private repository on a free plan.
| ($in.rulesets | failed and .error == 403) as $no_rulesets
| ($in.rulesets | failed and .error != 403) as $rulesets_unread
| (if ($in.rules_default | type) == "array" then $in.rules_default else [] end) as $rd
| (if ($in.rules_main | type) == "array" then $in.rules_main else [] end) as $rm
| ($in.workflows | failed) as $workflows_unread
| (if $workflows_unread then {} else ($in.workflows // {}) end) as $workflows
| [$workflows[]] as $texts

  # Why nothing can be said about the rules on a branch, or null when something can.
  # $rules is GitHub's answer for the branch.
| def dark($rules):
    if $no_rulesets then "Not checked: rulesets aren't available."
    elif $rulesets_unread or ($rules | failed) then "Not checked: GitHub didn't hand over the rules. Run the audit again."
    else null end;
  # A finding that rests on the rules of one branch.
  def rule_finding($layer; $id; $rules; $ok; $yes; $no; $fix):
    dark($rules) as $why
    | if $why != null then finding($layer; $id; null; $why; $fix)
      else finding($layer; $id; $ok; (if $ok then $yes else $no end); $fix) end;

  # The bypass lists of the rulesets behind a set of rules, or null when one is hidden.
  def bypasses:
    [.[].ruleset_id | select(type == "number")] | unique
    | map($in.ruleset_details[tostring] // {error: 0})
    | if any(failed or (.bypass_actors == null)) then null else map(.bypass_actors) end;
  def admin_always:
    any(.bypass_mode == "always"
      and ((.actor_type == "RepositoryRole" and .actor_id == 5) or .actor_type == "OrganizationAdmin"));

  def reads($secret):
    test("secrets\\." + $secret + "([^A-Za-z0-9_]|$)"; "i")
    or test("secrets\\[\\s*['\"]" + $secret + "['\"]\\s*\\]"; "i");

  def days_left($date):
    try ((($date | strptime("%Y-%m-%d") | mktime) - ($in.today | strptime("%Y-%m-%d") | mktime)) / 86400 | floor)
    catch null;

  def setting($answer; $on): if ($answer | unread) then null else $on end;

  dark($in.rules_default) as $default_dark
| dark($in.rules_main) as $main_dark
| ($rd | of("pull_request") | any(.parameters.required_approving_review_count >= 1)) as $approval
| ($rd | of("pull_request") | any(.parameters.require_last_push_approval == true)) as $reapproval
| (($rd | of("deletion") | length > 0) and ($rd | of("non_fast_forward") | length > 0)) as $default_protected
| ($rd | contexts) as $default_checks
| ($rm | contexts) as $main_checks
| ($rm | of("pull_request") | any(.parameters.allowed_merge_methods == ["merge"])) as $merge_only
| ($rm | of("required_linear_history") | length > 0) as $linear
| ($repo.allow_merge_commit == false) as $no_merge_commits
| ($rd | of("required_status_checks") | any(.parameters.strict_required_status_checks_policy == true)) as $default_strict
| ($rm | of("required_status_checks") | any(.parameters.strict_required_status_checks_policy == true)) as $main_strict
  # The rule on who may update main has a bypass list that is meant to have entries, so it
  # is judged apart from the rules nobody may skip.
| ($rm | of("update")) as $updates
| ($updates | bypasses) as $updates_bypass
| ($rm - $updates) as $main_checked
| ($main_checked | bypasses) as $main_bypass
| ([$rd[] | select(.type == "pull_request" or .type == "required_status_checks")] | bypasses) as $default_bypass
| ([$in.classic | to_entries[] | select(.value | failed | not) | .key]) as $classic
| ([$in.classic[] | select(unread)] | length > 0) as $classic_hidden
| (($rd + $rm | action_contexts | unique) as $required | $workflows | unreported($required)) as $unnamed
  # release-dispatch starts `release-pr.yml` by that name, so the name is part of the
  # flow. The publishing workflow is known by the action it calls. Only where no
  # workflow calls it is `release.yml` taken for one the repository wrote itself.
| ($workflows | publishing) as $publishing
| ((if ($workflows["release-pr.yml"] // "" | uses("open-release-pr")) then []
    else ["`release-pr.yml` doesn't use the shared `open-release-pr` action"] end)
    + (["publish-release", "release-guard"]
      | map(select(. as $action | $texts | any(uses($action)) | not)
        | "no workflow uses the shared `\(.)` action"))
  ) as $not_shared
| ((["release-pr.yml"] - ($workflows | keys))
    + (if ($publishing | length) > 0 or ($workflows | has("release.yml")) then [] else ["release.yml"] end)
  ) as $absent
| ($in.secrets | failed) as $secrets_unread
| ([$in.secrets.secrets[]?.name]) as $secrets
| ($secrets | map(select(. as $secret | $texts | any(reads($secret)) | not))) as $unused
| ($texts | any(test("secrets:\\s*inherit"))) as $inherits
  # The release token belongs in the release-pr environment, which only the default
  # branch may deploy to. A private repository on a free plan has neither rulesets nor
  # environments. A 404 is an environment that isn't there, or holds nothing.
| ($private and $no_rulesets) as $no_environments
| ($in.environment | missing) as $env_missing
| (($in.environment | unread) or ($in.environment_branches | unread)) as $env_unread
| ((if ($in.environment_branches | failed) then [] else [$in.environment_branches.branch_policies[]?] end)
   | map({name, type: (.type // "branch")})) as $env_branches
| (($env_missing | not) and ($env_unread | not)
   and $in.environment.deployment_branch_policy.custom_branch_policies == true
   and $env_branches == [{name: $default, type: "branch"}]) as $env_limited
| (($env_missing | not) and ($env_unread | not)
   and ($in.environment_branches | failed | not)
   and $in.environment.deployment_branch_policy.custom_branch_policies == true
   and $env_branches == []) as $env_none
| (if $no_environments then false else ($in.environment_secrets | unread) end) as $env_secrets_unread
| ($secrets | index("RELEASE_PR_TOKEN") != null) as $repo_token
| ((if $no_environments or ($in.environment_secrets | failed) then []
    else [$in.environment_secrets.secrets[]?.name] end)
   | index("RELEASE_PR_TOKEN") != null) as $env_token
| ($repo_token or $env_token) as $has_token
| ($secrets_unread or $env_secrets_unread) as $tokens_unread
| ($in.expires.value // null) as $expires
| (if $expires == null then null else days_left($expires) end) as $days
| ($repo.security_and_analysis // null) as $analysis
| (if $repo.permissions.admin == true then "isn't offered here. A private repository needs a paid plan for it"
   else "is visible to admins only" end) as $hidden
| "Not checked: the workflows couldn't be read. Run the audit again." as $no_workflows
| "Not checked: the repository's secrets couldn't be read, which takes an admin." as $no_secrets
| "Not checked: the secrets of the `release-pr` environment couldn't be read. Run the audit again." as $no_env_secrets

| {
    repo: $name,
    default_branch: $default,
    visibility: ($repo.visibility // (if $private then "private" else "public" end)),
    approvals: $approvals,
    findings: [
      # --- A: pull requests into the default branch, approved where someone approves ---
      finding("A"; "rulesets-available";
        (if $no_rulesets then false elif $rulesets_unread then null else true end);
        (if $no_rulesets then "Rulesets aren't available here. A private repository needs a paid plan to have them."
         elif $rulesets_unread then "Not checked: GitHub didn't hand over the rulesets (HTTP \($in.rulesets.error)). Run the audit again."
         else "Rulesets are available." end);
        "manual: make the repository public, or move its owner to a plan with rulesets for private repositories"),
      finding("A"; "classic-protection";
        (if ($classic | length) > 0 then false elif $classic_hidden then null else true end);
        (if ($classic | length) > 0 then "Classic branch protection is on for \($classic | listed). It applies on top of the rulesets and isn't part of the baseline."
         elif $classic_hidden then "Not checked: classic branch protection couldn't be read."
         else "No classic branch protection." end);
        "manual: remove it under Settings, Branches once the rulesets are in place"),
      rule_finding("A"; "default-ruleset"; $in.rules_default;
        ($rd | length > 0);
        "A ruleset covers `\($default)`."; "No active ruleset covers `\($default)`.";
        "repo-apply ruleset default\($keep)"),
      (if $nobody then
        rule_finding("A"; "default-approval"; $in.rules_default;
          ($approval | not);
          "A pull request into `\($default)` needs no approval, and nobody here gives one.";
          "A pull request into `\($default)` needs an approval, and nobody here gives one, so only an admin's bypass merges it.";
          "repo-apply ruleset default --approvals 0")
       else
        rule_finding("A"; "default-approval"; $in.rules_default;
          $approval;
          "A pull request into `\($default)` needs an approval."; "A pull request into `\($default)` needs no approval, so nothing waits for a review.";
          "repo-apply ruleset default")
       end),
      (if $nobody then
        finding("A"; "default-last-push-approval"; null; "Doesn't apply: nobody approves pull requests here."; null)
       else
        rule_finding("A"; "default-last-push-approval"; $in.rules_default;
          $reapproval;
          "A push after the approval needs a new approval."; "An approval stays valid after a later push, so unreviewed commits can merge.";
          "repo-apply ruleset default")
       end),
      rule_finding("A"; "default-protected"; $in.rules_default;
        $default_protected;
        "`\($default)` can't be deleted or force-pushed."; "`\($default)` can be deleted or force-pushed.";
        "repo-apply ruleset default\($keep)"),
      rule_finding("A"; "default-required-check"; $in.rules_default;
        ($default_checks | length > 0);
        "`\($default)` requires \($default_checks | listed) to pass."; "`\($default)` requires no status check, so a pull request can merge with failing CI.";
        "repo-apply ruleset default\($keep) --check NAME, with the name of the CI job"),
      rule_finding("A"; "default-not-strict"; $in.rules_default;
        ($default_strict | not);
        "`\($default)` doesn't require branches to be up to date.";
        "`\($default)` requires branches to be up to date. A pull request then needs a push whenever another one merges first\(if $nobody then "" else ", and each push needs a new approval" end).";
        "repo-apply ruleset default\($keep)"),
      (if $nobody then
        finding("A"; "auto-merge"; null;
          "Doesn't apply: with no approval required, auto-merge would merge a pull request as soon as its checks pass."; null)
       else
        finding("A"; "auto-merge";
          (if ($repo | has("allow_auto_merge") | not) then null
           elif $repo.allow_auto_merge != true then false
           elif $default_dark != null then null
           else $approval end);
          (if ($repo | has("allow_auto_merge") | not) then "Not checked: only someone who can push to the repository sees whether auto-merge is on."
           elif $repo.allow_auto_merge != true then "Auto-merge is off, so an approval doesn't merge a pull request by itself."
           elif $default_dark != null then "Not checked: auto-merge is on, and whether an approval is required couldn't be read."
           elif $approval then "Auto-merge is on, and it waits for an approval."
           else "Auto-merge is on and no approval is required, so a pull request merges as soon as its checks pass." end);
          (if $repo.allow_auto_merge != true then "repo-apply flags" else "repo-apply ruleset default" end))
       end),
      finding("A"; "delete-branch-on-merge";
        (if ($repo | has("delete_branch_on_merge") | not) then null else $repo.delete_branch_on_merge == true end);
        (if ($repo | has("delete_branch_on_merge") | not) then "Not checked: only someone who can push to the repository sees whether merged branches are deleted."
         elif $repo.delete_branch_on_merge == true then "Merged branches are deleted."
         else "Merged branches are left behind." end);
        "repo-apply flags\($keep)"),

      # --- B: releases through a dev-to-main pull request ---
      finding("B"; "default-branch-dev";
        ($default == "dev");
        (if $default == "dev" then "`dev` is the default branch." else "The default branch is `\($default)`. The release flow works on `dev` and releases by merging it into `main`." end);
        "repo-apply default-branch dev"),
      finding("B"; "main-branch";
        (if ($in.main_branch | unread) then null else ($in.main_branch | failed | not) end);
        (if ($in.main_branch | unread) then "Not checked: GitHub didn't say whether `main` exists."
         elif ($in.main_branch | failed) then "There is no `main` branch to release into."
         else "`main` exists." end);
        "manual: create main from the commit of the latest release"),
      rule_finding("B"; "main-ruleset"; $in.rules_main;
        ($rm | length > 0);
        "A ruleset covers `main`."; "No active ruleset covers `main`.";
        "repo-apply ruleset main"),
      rule_finding("B"; "main-protected"; $in.rules_main;
        (($rm | of("deletion") | length > 0) and ($rm | of("non_fast_forward") | length > 0));
        "`main` can't be deleted or force-pushed."; "`main` can be deleted or force-pushed.";
        "repo-apply ruleset main"),
      rule_finding("B"; "main-merge-commits-only"; $in.rules_main;
        ($merge_only and ($linear | not) and ($no_merge_commits | not));
        "`main` takes merge commits only.";
        (if $linear then "`main` requires a linear history, which rules out the merge commit a release is."
         elif $no_merge_commits then "The repository doesn't allow merge commits, and a release merges into `main` no other way."
         else "`main` accepts squash or rebase merges. Those give `main` commits that `dev` doesn't have, and the next release pull request conflicts." end);
        (if $linear then "manual: remove the linear history rule from the ruleset on main under Settings, Rules"
         elif $no_merge_commits then "manual: gh api -X PATCH repos/\($name) -F allow_merge_commit=true"
         else "repo-apply ruleset main" end)),
      rule_finding("B"; "main-required-checks"; $in.rules_main;
        (($main_checks | index("Checks") != null) and ($main_checks | index("Release guard") != null));
        "`main` requires `Checks` and `Release guard`.";
        "`main` requires \(if ($main_checks | length) == 0 then "no status checks" else ($main_checks | listed) end), not both `Checks` and `Release guard`.";
        "repo-apply ruleset main"),
      rule_finding("B"; "main-not-strict"; $in.rules_main;
        ($main_strict | not);
        "`main` doesn't require branches to be up to date."; "`main` requires branches to be up to date. `dev` then has to merge `main` back after every release.";
        "repo-apply ruleset main"),
      finding("B"; "main-no-bypass";
        (if $main_dark != null or ($main_checked | length) == 0 or $main_bypass == null then null else ($main_bypass | all(length == 0)) end);
        (if $main_dark != null then $main_dark
         elif ($main_checked | length) == 0 then "Not checked: no ruleset with checks covers `main`."
         elif $main_bypass == null then "Not checked: the bypass list of `main`'s ruleset is visible to admins only."
         elif ($main_bypass | all(length == 0)) then "Nobody can skip the checks on `main`."
         else "Someone can bypass the rules on `main`, so a release can skip its checks." end);
        "repo-apply ruleset main"),
      finding("B"; "main-merge-restricted";
        (if $main_dark != null then null
         elif ($updates | length) == 0 then false
         elif $updates_bypass == null then null
         else ($updates_bypass | all(length > 0 and (any(open_to_writers) | not))) end);
        (if $main_dark != null then $main_dark
         elif ($updates | length) == 0 then "Anyone with write access, a bot included, can merge a pull request of their own into `main`, and that merge is a release."
         elif $updates_bypass == null then "Not checked: the list of who may merge into `main` is visible to admins only."
         elif ($updates_bypass | any(length == 0)) then "Nobody may merge into `main`, so no release can either."
         elif ($updates_bypass | any(any(open_to_writers))) then "Apps, deploy keys or everyone with write access may merge into `main`, next to the repository's admins."
         else "Only the people the owner chose, such as repository admins, can merge into `main`." end);
        "repo-apply ruleset main-updates"),
      finding("B"; "release-bump-can-push";
        (if $default_dark != null or $default_bypass == null then null else ($default_bypass | all(admin_always)) end);
        (if $default_dark != null then $default_dark
         elif $default_bypass == null then "Not checked: the bypass list of `\($default)`'s ruleset is visible to admins only."
         elif ($default_bypass | all(admin_always)) then "A repository admin can push to `\($default)`, which the release workflow does for its version bump."
         else "No admin bypass on `\($default)`, so the release workflow can't push its version bump." end);
        "repo-apply ruleset default\($keep)"),
      finding("B"; "release-workflows";
        (if $workflows_unread then null else ($absent | length == 0) end);
        (if $workflows_unread then $no_workflows
         elif ($absent | length) == 0 then
           "`release-pr.yml` and \(if ($publishing | length) > 0 then $publishing | listed else "`release.yml`" end) are in place."
         else "Missing from `.github/workflows` on `\($default)`: \($absent | listed)." end);
        "file"),
      finding("B"; "shared-actions";
        (if $workflows_unread or ($absent | length) == 2 then null else ($not_shared | length == 0) end);
        (if $workflows_unread then $no_workflows
         elif ($absent | length) == 2 then "Not checked: there are no release workflows yet."
         elif ($not_shared | length) == 0 then "The release workflows call the toolkit's shared actions."
         else "The release logic lives in this repository's own workflows: \($not_shared | join("; "))." end);
        "file"),
      finding("B"; "check-names";
        (if $workflows_unread or $default_dark != null or $main_dark != null then null else ($unnamed | length == 0) end);
        (if $workflows_unread then $no_workflows
         elif $default_dark != null then $default_dark
         elif $main_dark != null then $main_dark
         elif ($unnamed | length) == 0 then "A workflow job reports every check that GitHub Actions has to report."
         else "No workflow job reports \($unnamed | listed). Unless something other than a workflow reports it, that required check never comes in and pull requests can't merge." end);
        "file"),
      finding("B"; "release-token";
        (if $tokens_unread then null else $has_token end);
        (if $secrets_unread then $no_secrets
         elif $env_secrets_unread then $no_env_secrets
         elif $env_token then "The `RELEASE_PR_TOKEN` secret is set in the `release-pr` environment."
         elif $repo_token then "The `RELEASE_PR_TOKEN` secret is set."
         else "The `RELEASE_PR_TOKEN` secret isn't set, so the release workflow can't push or open its pull request." end);
        (if $no_environments
         then "manual: create a fine-grained token for this repository with read and write on Contents and Pull requests, then run gh secret set RELEASE_PR_TOKEN in your own terminal"
         else "manual: create a fine-grained token for this repository with read and write on Contents and Pull requests, then run gh secret set RELEASE_PR_TOKEN --env release-pr in your own terminal" end)),
      finding("B"; "release-token-expiry";
        (if $tokens_unread or ($has_token | not) or ($in.expires | unread) then null else ($days != null and $days >= 14) end);
        (if $secrets_unread then $no_secrets
         elif $env_secrets_unread then $no_env_secrets
         elif ($has_token | not) then "Not checked: there is no release token yet."
         elif ($in.expires | unread) then "Not checked: the `RELEASE_PR_TOKEN_EXPIRES` variable couldn't be read."
         elif $expires == null then "The `RELEASE_PR_TOKEN_EXPIRES` variable isn't set, so nothing warns before the token runs out."
         elif $days == null then "`RELEASE_PR_TOKEN_EXPIRES` is `\($expires)`, which isn't a date like 2027-01-31."
         elif $days < 0 then "The release token ran out on \($expires)."
         elif $days < 14 then "The release token runs out on \($expires), in \($days) days."
         else "The release token is good until \($expires)." end);
        "manual: renew the token, set the secret again, then run gh variable set RELEASE_PR_TOKEN_EXPIRES --body YYYY-MM-DD"),
      finding("B"; "release-token-environment";
        (if $no_environments then false
         elif $secrets_unread or $env_unread then null
         else ($env_limited and ($repo_token | not)) end);
        (if $no_environments then "A private repository needs a paid plan to have environments, so the release token can only be a repository secret here, and any workflow pushed to any branch can read it, also one the bot pushes."
         elif $secrets_unread then $no_secrets
         elif $env_unread then "Not checked: the `release-pr` environment couldn't be read. Run the audit again."
         elif $env_missing then "There is no `release-pr` environment to keep the release token in.\(if $repo_token then " It is a repository secret, which any workflow pushed to any branch can read, also one the bot pushes." else "" end)"
         elif $env_none then "No branch may deploy to the `release-pr` environment, so the release workflow can't read the release token there."
         elif ($env_limited | not) then "Branches or tags other than `\($default)` may deploy to the `release-pr` environment, so a workflow pushed to one of them could read the release token there."
         elif $repo_token then "The release token is a repository secret, which any workflow pushed to any branch can read, also one the bot pushes."
         else "Only `\($default)` may deploy to the `release-pr` environment, and the release token isn't a repository secret." end);
        (if $no_environments then "manual: make the repository public, or move its owner to a plan with environments for private repositories, or take the Workflows permission from the bot's GitHub App, which stops the bot from pushing workflow files"
         elif $env_missing or ($env_limited | not) then "repo-apply release-environment"
         else "manual: once release-pr.yml runs in the release-pr environment, create a new token, run gh secret set RELEASE_PR_TOKEN --env release-pr in your own terminal, then gh secret delete RELEASE_PR_TOKEN, and revoke the old token" end)),
      finding("B"; "unused-secrets";
        (if $secrets_unread or $workflows_unread or $inherits then null else ($unused | length == 0) end);
        (if $secrets_unread then $no_secrets
         elif $workflows_unread then $no_workflows
         elif $inherits then "Not checked: a workflow hands every secret to another one with `secrets: inherit`."
         elif ($unused | length) == 0 then "Every Actions secret is used by a workflow."
         else "No workflow on `\($default)` uses these secrets: \($unused | listed)." end);
        "manual: delete each one with gh secret delete NAME once you are sure nothing needs it"),

      # --- C: security ---
      finding("C"; "dependabot-config";
        $in.dependabot;
        (if $in.dependabot == null then "Not checked: GitHub didn't say whether `.github/dependabot.yml` is there."
         elif $in.dependabot then "`.github/dependabot.yml` is in place."
         else "There is no `.github/dependabot.yml`, so dependencies and actions aren't kept up to date." end);
        "file"),
      finding("C"; "dependabot-alerts";
        setting($in.alerts; $in.alerts | failed | not);
        (if ($in.alerts | failed | not) then "Dependabot alerts are on." elif ($in.alerts | missing) then "Dependabot alerts are off." else "Not checked: Dependabot alerts couldn't be read." end);
        "repo-apply security"),
      finding("C"; "security-updates";
        setting($in.fixes; $in.fixes.enabled == true);
        (if ($in.fixes | unread) then "Not checked: Dependabot security updates couldn't be read."
         elif $in.fixes.enabled == true then "Dependabot security updates are on." else "Dependabot security updates are off." end);
        "repo-apply security"),
      finding("C"; "secret-scanning";
        (if $analysis == null then null else $analysis.secret_scanning.status == "enabled" end);
        (if $analysis == null then "Not checked: secret scanning \($hidden)."
         elif $analysis.secret_scanning.status == "enabled" then "Secret scanning is on." else "Secret scanning is off." end);
        "repo-apply security"),
      finding("C"; "push-protection";
        (if $analysis == null then null else $analysis.secret_scanning_push_protection.status == "enabled" end);
        (if $analysis == null then "Not checked: push protection \($hidden)."
         elif $analysis.secret_scanning_push_protection.status == "enabled" then "Push protection is on."
         else "Push protection is off, so a pushed secret isn't stopped." end);
        "repo-apply security"),
      finding("C"; "private-vulnerability-reporting";
        (if $private or ($in.reporting | failed) then null else $in.reporting.enabled == true end);
        (if $private then "Doesn't apply: private vulnerability reporting is for public repositories."
         elif ($in.reporting | failed) then "Not checked: private vulnerability reporting couldn't be read."
         elif $in.reporting.enabled == true then "Private vulnerability reporting is on."
         else "Private vulnerability reporting is off, so a finder has no private way to report a hole." end);
        "repo-apply security"),
      finding("C"; "security-policy";
        $in.policy;
        (if $in.policy == null then "Not checked: GitHub didn't say whether `SECURITY.md` is there."
         elif $in.policy then "`SECURITY.md` is in place."
         else "There is no `SECURITY.md` telling people how to report a vulnerability." end);
        "file"),
      finding("C"; "workflow-token-read-only";
        (if ($in.workflow_permissions | failed) then null
         else ($in.workflow_permissions.default_workflow_permissions == "read"
               and $in.workflow_permissions.can_approve_pull_request_reviews != true) end);
        (if ($in.workflow_permissions | failed) then "Not checked: the workflow token's default rights are visible to admins only."
         elif $in.workflow_permissions.default_workflow_permissions != "read" then "Workflows get a read and write token by default."
         elif $in.workflow_permissions.can_approve_pull_request_reviews == true then "Workflows may create and approve pull requests, which would let one approve a pull request."
         else "Workflows get a read-only token by default and can't approve pull requests." end);
        "repo-apply security"),
      # Anyone who can push can move a tag. Only an immutable release's tag stays put.
      finding("C"; "immutable-releases";
        (if ($in.immutable | missing) then false else setting($in.immutable; $in.immutable.enabled == true) end);
        (if ($in.immutable | missing) or $in.immutable.enabled == false then
           "Releases aren't immutable, so anyone who can push, a bot included, can move a published release's tag to code nobody reviewed."
         elif $in.immutable.error == 403 then "Not checked: whether releases are immutable is visible to admins only."
         elif ($in.immutable | unread) then "Not checked: whether releases are immutable couldn't be read. Run the audit again."
         else "Releases are immutable, so a published release's tag can't be moved." end);
        "repo-apply security")
    ]
  }
