# Turns what repo-audit read from GitHub into findings.
#
# Input: one object, keyed as repo-audit names its answers. An answer of {"error": N}
# stands for an HTTP error with status N.
#
# Each finding is {layer, id, ok, summary, fix}. `ok` is true, false, or null when it
# couldn't be told from here. `fix` is set only when `ok` is false: a repo-apply
# command, "file" for a change that goes through a pull request, or "manual: ...".

def failed: type == "object" and has("error");
def missing: failed and .error == 404;
def of($type): map(select(.type == $type));
def contexts: [of("required_status_checks")[] | .parameters.required_status_checks[]?.context];
def finding($layer; $id; $ok; $summary; $fix):
  {layer: $layer, id: $id, ok: $ok, summary: $summary, fix: (if $ok == false then $fix else null end)};
def listed: map("`\(.)`") | join(", ");

. as $in
| $in.repo as $repo
| $in.name as $name
| $repo.default_branch as $default
| ($repo.private == true) as $private
| ($in.rulesets | failed) as $no_rulesets
| (if ($in.rules_default | type) == "array" then $in.rules_default else [] end) as $rd
| (if ($in.rules_main | type) == "array" then $in.rules_main else [] end) as $rm
| ($in.workflows // {}) as $workflows
| [$workflows[]] as $texts

# A finding about rules is unknown when rulesets can't be read at all.
| def ruled($ok): if $no_rulesets then null else $ok end;
  def rules_summary($yes; $no): if $no_rulesets then "Not checked: rulesets aren't available." else (if . then $yes else $no end) end;

  # The bypass lists of the rulesets behind a set of rules, or null when one is hidden.
  def bypasses:
    [.[].ruleset_id | select(type == "number")] | unique
    | map($in.ruleset_details[tostring] // {error: 0})
    | if any(failed or (.bypass_actors == null)) then null else map(.bypass_actors) end;
  def admin_always:
    any(.bypass_mode == "always"
      and ((.actor_type == "RepositoryRole" and .actor_id == 5) or .actor_type == "OrganizationAdmin"));

  def job_names:
    [$texts[] | split("\n")[]
      | (capture("^\\s+name:\\s*[\"']?(?<n>[^\"'#]+?)[\"']?\\s*(#.*)?$").n),
        (capture("^  (?<n>[A-Za-z0-9_-]+):\\s*$").n)];
  def uses($action): test("(solo-developer-toolkit|\\.)/actions/" + $action + "@?");

  def days_left($date):
    try ((($date | strptime("%Y-%m-%d") | mktime) - ($in.today | strptime("%Y-%m-%d") | mktime)) / 86400 | floor)
    catch null;

  def setting($answer; $on): if ($answer | failed) and ($answer | missing | not) then null else $on end;

  ($rd | of("pull_request") | any(.parameters.required_approving_review_count >= 1)) as $approval
| ($rd | of("pull_request") | any(.parameters.require_last_push_approval == true)) as $reapproval
| (($rd | of("deletion") | length > 0) and ($rd | of("non_fast_forward") | length > 0)) as $default_protected
| ($rd | contexts) as $default_checks
| ($rm | contexts) as $main_checks
| ($rm | of("pull_request") | any(.parameters.allowed_merge_methods == ["merge"])) as $merge_only
| ($rm | of("required_status_checks") | any(.parameters.strict_required_status_checks_policy == true)) as $strict
| ($rm | bypasses) as $main_bypass
| ([$rd[] | select(.type == "pull_request" or .type == "required_status_checks")] | bypasses) as $default_bypass
| ([$in.classic | to_entries[] | select(.value | failed | not) | .key]) as $classic
| ([$in.classic[] | select(failed and (missing | not))] | length > 0) as $classic_hidden
| ((($default_checks + $main_checks) | unique) - job_names) as $unnamed
| ([["release-pr.yml", "open-release-pr"], ["release.yml", "publish-release"]]
    | map(. as [$file, $action]
      | select(($workflows[$file] // "") | uses($action) | not)
      | "`\($file)` doesn't use the shared `\($action)` action")
    + (if ($texts | any(uses("release-guard"))) then [] else ["no workflow uses the shared `release-guard` action"] end)
  ) as $not_shared
| ((["release-pr.yml", "release.yml"] - ($workflows | keys)) | length == 2) as $no_release_workflows
| ([$in.secrets.secrets[]?.name]) as $secrets
| ($secrets | map(select(. as $secret | $texts | any(test("secrets\\." + $secret + "([^A-Za-z0-9_]|$)")) | not))) as $unused
| ($secrets | index("RELEASE_PR_TOKEN") != null) as $has_token
| ($in.expires.value // null) as $expires
| (if $expires == null then null else days_left($expires) end) as $days
| ($repo.security_and_analysis // null) as $analysis
| (if $repo.permissions.admin == true then "isn't offered here. A private repository needs a paid plan for it"
   else "is visible to admins only" end) as $hidden

| {
    repo: $name,
    default_branch: $default,
    visibility: ($repo.visibility // (if $private then "private" else "public" end)),
    findings: [
      # --- A: pull requests from the bot, approved by the owner ---
      finding("A"; "remote-https";
        (if $in.remote == "" then null else $in.remote == "https" end);
        (if $in.remote == "" then "Not checked: the audit didn't run in a clone of this repository."
         elif $in.remote == "https" then "This clone's origin is a plain HTTPS remote."
         else "This clone's origin isn't a plain HTTPS remote, so git doesn't act as the bot here." end);
        "manual: git remote set-url origin https://github.com/\($name).git"),
      finding("A"; "app-installed";
        (if $in.app == "" then null else $in.app == "true" end);
        (if $in.app == "" then "Not checked: the bot isn't set up on this machine."
         elif $in.app == "true" then "The bot's GitHub App is installed here and can get a token."
         else "The bot couldn't get a token for this repository. Its GitHub App may not be installed here." end);
        "manual: install the App at https://github.com/apps/\($in.app_slug)/installations/new"),
      finding("A"; "rulesets-available";
        ($no_rulesets | not);
        (if $no_rulesets then "Rulesets can't be read here. A private repository needs a paid plan to have them."
         else "Rulesets are available." end);
        "manual: make the repository public, or move its owner to a plan with rulesets for private repositories"),
      finding("A"; "classic-protection";
        (if ($classic | length) > 0 then false elif $classic_hidden then null else true end);
        (if ($classic | length) > 0 then "Classic branch protection is on for \($classic | listed). It applies on top of the rulesets and isn't part of the baseline."
         elif $classic_hidden then "Not checked: classic branch protection couldn't be read."
         else "No classic branch protection." end);
        "manual: remove it under Settings, Branches once the rulesets are in place"),
      finding("A"; "default-ruleset";
        ruled($rd | length > 0);
        ($rd | length > 0 | rules_summary("A ruleset covers `\($default)`."; "No active ruleset covers `\($default)`."));
        "repo-apply ruleset default"),
      finding("A"; "default-approval";
        ruled($approval);
        ($approval | rules_summary("A pull request into `\($default)` needs an approval."; "A pull request into `\($default)` needs no approval, so nothing waits for the owner."));
        "repo-apply ruleset default"),
      finding("A"; "default-last-push-approval";
        ruled($reapproval);
        ($reapproval | rules_summary("A push after the approval needs a new approval."; "An approval stays valid after a later push, so unreviewed commits can merge."));
        "repo-apply ruleset default"),
      finding("A"; "default-protected";
        ruled($default_protected);
        ($default_protected | rules_summary("`\($default)` can't be deleted or force-pushed."; "`\($default)` can be deleted or force-pushed."));
        "repo-apply ruleset default"),
      finding("A"; "default-required-check";
        ruled($default_checks | length > 0);
        ($default_checks | length > 0 | rules_summary("`\($default)` requires \($default_checks | listed) to pass."; "`\($default)` requires no status check, so a pull request can merge with failing CI."));
        "repo-apply ruleset default --check NAME, with the name of the CI job"),
      finding("A"; "auto-merge";
        (if $repo.allow_auto_merge != true then false else ruled($approval) end);
        (if $repo.allow_auto_merge != true then "Auto-merge is off, so the owner's approval doesn't merge a pull request by itself."
         elif $no_rulesets then "Auto-merge is on. Whether an approval is required couldn't be checked."
         elif $approval then "Auto-merge is on, and it waits for the owner's approval."
         else "Auto-merge is on and no approval is required, so a pull request merges as soon as its checks pass." end);
        (if $repo.allow_auto_merge != true then "repo-apply flags" else "repo-apply ruleset default" end)),
      finding("A"; "delete-branch-on-merge";
        ($repo.delete_branch_on_merge == true);
        (if $repo.delete_branch_on_merge == true then "Merged branches are deleted." else "Merged branches are left behind." end);
        "repo-apply flags"),

      # --- B: releases through a dev-to-main pull request ---
      finding("B"; "default-branch-dev";
        ($default == "dev");
        (if $default == "dev" then "`dev` is the default branch." else "The default branch is `\($default)`. The release flow works on `dev` and releases by merging it into `main`." end);
        "repo-apply default-branch dev"),
      finding("B"; "main-branch";
        ($in.main_branch | failed | not);
        (if ($in.main_branch | failed) then "There is no `main` branch to release into." else "`main` exists." end);
        "manual: create main from the commit of the latest release"),
      finding("B"; "main-ruleset";
        ruled($rm | length > 0);
        ($rm | length > 0 | rules_summary("A ruleset covers `main`."; "No active ruleset covers `main`."));
        "repo-apply ruleset main"),
      finding("B"; "main-protected";
        ruled(($rm | of("deletion") | length > 0) and ($rm | of("non_fast_forward") | length > 0));
        ((($rm | of("deletion") | length > 0) and ($rm | of("non_fast_forward") | length > 0)) | rules_summary("`main` can't be deleted or force-pushed."; "`main` can be deleted or force-pushed."));
        "repo-apply ruleset main"),
      finding("B"; "main-merge-commits-only";
        ruled($merge_only);
        ($merge_only | rules_summary("`main` takes merge commits only."; "`main` accepts squash or rebase merges. Those give `main` commits that `dev` doesn't have, and the next release pull request conflicts."));
        "repo-apply ruleset main"),
      finding("B"; "main-required-checks";
        ruled(($main_checks | index("Checks") != null) and ($main_checks | index("Release guard") != null));
        ((($main_checks | index("Checks") != null) and ($main_checks | index("Release guard") != null)) | rules_summary("`main` requires `Checks` and `Release guard`."; "`main` requires \(if ($main_checks | length) == 0 then "no status checks" else ($main_checks | listed) end), not both `Checks` and `Release guard`."));
        "repo-apply ruleset main"),
      finding("B"; "main-not-strict";
        ruled($strict | not);
        ($strict | not | rules_summary("`main` doesn't require branches to be up to date."; "`main` requires branches to be up to date. `dev` then has to merge `main` back after every release."));
        "repo-apply ruleset main"),
      finding("B"; "main-no-bypass";
        (if $no_rulesets or $main_bypass == null then null else ($main_bypass | all(length == 0)) end);
        (if $no_rulesets then "Not checked: rulesets aren't available."
         elif $main_bypass == null then "Not checked: the bypass list of `main`'s ruleset is visible to admins only."
         elif ($main_bypass | all(length == 0)) then "Nobody can bypass the rules on `main`."
         else "Someone can bypass the rules on `main`, so a release can skip its checks." end);
        "repo-apply ruleset main"),
      finding("B"; "release-bump-can-push";
        (if $no_rulesets or $default_bypass == null then null else ($default_bypass | all(admin_always)) end);
        (if $no_rulesets then "Not checked: rulesets aren't available."
         elif $default_bypass == null then "Not checked: the bypass list of `\($default)`'s ruleset is visible to admins only."
         elif ($default_bypass | all(admin_always)) then "A repository admin can push to `\($default)`, which the release workflow does for its version bump."
         else "No admin bypass on `\($default)`, so the release workflow can't push its version bump." end);
        "repo-apply ruleset default"),
      finding("B"; "release-workflows";
        (["release-pr.yml", "release.yml"] - ($workflows | keys) | length == 0);
        ((["release-pr.yml", "release.yml"] - ($workflows | keys)) as $absent
         | if ($absent | length) == 0 then "`release-pr.yml` and `release.yml` are in place."
           else "Missing from `.github/workflows` on `\($default)`: \($absent | listed)." end);
        "file"),
      finding("B"; "shared-actions";
        (if $no_release_workflows then null else ($not_shared | length == 0) end);
        (if $no_release_workflows then "Not checked: there are no release workflows yet."
         elif ($not_shared | length) == 0 then "The release workflows call the toolkit's shared actions."
         else "The release logic lives in this repository's own workflows: \($not_shared | join("; "))." end);
        "file"),
      finding("B"; "check-names";
        ruled($unnamed | length == 0);
        (($unnamed | length == 0) | rules_summary("Every required check is the name of a workflow job."; "No workflow job is named \($unnamed | listed), so that required check never reports and pull requests can't merge."));
        "file"),
      finding("B"; "release-token";
        ($secrets | index("RELEASE_PR_TOKEN") != null);
        (if ($secrets | index("RELEASE_PR_TOKEN") != null) then "The `RELEASE_PR_TOKEN` secret is set."
         else "The `RELEASE_PR_TOKEN` secret isn't set, so the release workflow can't push or open its pull request." end);
        "manual: create a fine-grained token for this repository with read and write on Contents and Pull requests, then run gh secret set RELEASE_PR_TOKEN in your own terminal"),
      finding("B"; "release-token-expiry";
        (if $has_token then ($days != null and $days >= 14) else null end);
        (if ($has_token | not) then "Not checked: there is no release token yet."
         elif $expires == null then "The `RELEASE_PR_TOKEN_EXPIRES` variable isn't set, so nothing warns before the token runs out."
         elif $days == null then "`RELEASE_PR_TOKEN_EXPIRES` is `\($expires)`, which isn't a date like 2027-01-31."
         elif $days < 0 then "The release token ran out on \($expires)."
         elif $days < 14 then "The release token runs out on \($expires), in \($days) days."
         else "The release token is good until \($expires)." end);
        "manual: renew the token, set the secret again, then run gh variable set RELEASE_PR_TOKEN_EXPIRES --body YYYY-MM-DD"),
      finding("B"; "unused-secrets";
        ($unused | length == 0);
        (if ($unused | length) == 0 then "Every Actions secret is used by a workflow."
         else "No workflow on `\($default)` uses these secrets: \($unused | listed)." end);
        "manual: delete each one with gh secret delete NAME once you are sure nothing needs it"),

      # --- C: security ---
      finding("C"; "dependabot-config";
        $in.dependabot;
        (if $in.dependabot then "`.github/dependabot.yml` is in place." else "There is no `.github/dependabot.yml`, so dependencies and actions aren't kept up to date." end);
        "file"),
      finding("C"; "dependabot-alerts";
        setting($in.alerts; $in.alerts | failed | not);
        (if ($in.alerts | failed | not) then "Dependabot alerts are on." elif ($in.alerts | missing) then "Dependabot alerts are off." else "Not checked: Dependabot alerts couldn't be read." end);
        "repo-apply security"),
      finding("C"; "security-updates";
        setting($in.fixes; $in.fixes.enabled == true);
        (if ($in.fixes | failed) and ($in.fixes | missing | not) then "Not checked: Dependabot security updates couldn't be read."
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
        (if $in.policy then "`SECURITY.md` is in place." else "There is no `SECURITY.md` telling people how to report a vulnerability." end);
        "file"),
      finding("C"; "workflow-token-read-only";
        (if ($in.workflow_permissions | failed) then null
         else ($in.workflow_permissions.default_workflow_permissions == "read"
               and $in.workflow_permissions.can_approve_pull_request_reviews != true) end);
        (if ($in.workflow_permissions | failed) then "Not checked: the workflow token's default rights are visible to admins only."
         elif $in.workflow_permissions.default_workflow_permissions != "read" then "Workflows get a read and write token by default."
         elif $in.workflow_permissions.can_approve_pull_request_reviews == true then "Workflows may approve pull requests, which would let one approve the bot's."
         else "Workflows get a read-only token by default and can't approve pull requests." end);
        "repo-apply security")
    ]
  }
