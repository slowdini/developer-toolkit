# Turns what release-check read into findings.
#
# Input: {repo, default, version, manifest_version, workflow, tags, releases, covers,
# back, registry, registry_name, registry_version}. `workflow` is the file name of the
# workflow that publishes the release. An answer of {"error": N} stands for an
# HTTP error, and null for a question that wasn't asked.
#
# Each finding is {id, ok, summary, fix}. `ok` is true, false, or null when it couldn't
# be told from here. `fix` is set only when `ok` is false, and starts with "manual:".

def failed: type == "object" and has("error");
def finding($id; $ok; $summary; $fix):
  {id: $id, ok: $ok, summary: $summary, fix: (if $ok == false then $fix else null end)};
def listed: map("`\(.)`") | join(", ");
def filled: select(. != null and . != "");
def plural($n; $word): "\($n) \($word)\(if $n == 1 then "" else "s" end)";

. as $in
| "v\($in.version)" as $tag
| ([$in.tags[]?.ref]) as $refs
| ($refs | index("refs/tags/\($tag)") != null) as $tagged
| (first($in.releases[]? | select(.tag_name == $tag)) // null) as $release
| ([$in.releases[]? | select(.draft == true and .tag_name != $tag)
    | (.name | filled) // (.tag_name | filled) // "an untitled draft"]) as $drafts
| ($release.body // "") as $notes
| ($notes | test("<!-- release-notes:todo -->|Replace this paragraph")) as $placeholder
| "manual: look at the release workflow's latest runs with gh run list --workflow \($in.workflow) --limit 3, and rerun the one that failed" as $rerun
| {
    repo: $in.repo,
    version: $in.version,
    tag: $tag,
    workflow: $in.workflow,
    findings: [
      finding("version-tagged";
        (if $in.manifest_version == "" then null
         else ($refs | index("refs/tags/v\($in.manifest_version)") != null) end);
        (if $in.manifest_version == "" then "Not checked: the version on `main` couldn't be read from here, so this looks at \($tag)."
         elif ($refs | index("refs/tags/v\($in.manifest_version)") != null) then "`main` is at version \($in.manifest_version), which is tagged."
         else "`main` is at version \($in.manifest_version) and there is no tag v\($in.manifest_version), so the release workflow didn't finish." end);
        $rerun),
      finding("release-published";
        ($release != null and $release.draft != true);
        (if $release == null then "There is no GitHub release for \($tag)."
         elif $release.draft == true then "The release for \($tag) is still a draft, so nobody sees it."
         else "The release for \($tag) is published." end);
        (if $release == null then $rerun else "manual: gh release edit \($tag) --draft=false" end)),
      finding("notes-written";
        (if $release == null then null else ($notes != "" and ($placeholder | not)) end);
        (if $release == null then "Not checked: there is no release for \($tag)."
         elif $notes == "" then "The release for \($tag) has no notes."
         elif $placeholder then "The notes of \($tag) are the placeholder nobody replaced."
         else "The release for \($tag) has notes." end);
        "manual: write the notes to a file, then gh release edit \($tag) --notes-file FILE"),
      finding("release-covers-main";
        (if ($tagged | not) or ($in.covers | failed) then null else $in.covers.ahead_by == 0 end);
        (if ($tagged | not) then "Not checked: \($tag) isn't tagged."
         elif ($in.covers | failed) then "Not checked: \($tag) couldn't be compared with `main`."
         elif $in.covers.ahead_by == 0 then "`main` is at \($tag)."
         else "`main` has \(plural($in.covers.ahead_by; "commit")) after \($tag) that no release covers." end);
        "manual: if the release workflow failed for them, rerun it. Otherwise they reach users only with the next release pull request"),
      finding("no-stray-drafts";
        ($drafts | length == 0);
        (if ($drafts | length) == 0 then "No draft release is left over."
         else "Draft releases are left over: \($drafts | listed)." end);
        "manual: publish or delete each one on the repository's Releases page"),
      finding("registry-version";
        (if $in.registry == "" or $in.registry_version == "" then null
         else $in.registry_version == $in.version end);
        (if $in.registry == "" then "Not checked: the release workflow doesn't publish to npm or crates.io."
         elif $in.registry_version == "" then "Not checked: `\($in.registry_name)` couldn't be read from \($in.registry)."
         elif $in.registry_version == $in.version then "\($in.registry) has `\($in.registry_name)` at \($in.version)."
         else "\($in.registry) has `\($in.registry_name)` at \($in.registry_version), not \($in.version)." end);
        "manual: look at the publish step in the release workflow's run"),
      finding("dev-has-main";
        (if $in.back == null or ($in.back | failed) then null else ($in.back.files // [] | length == 0) end);
        (if $in.back == null then "Not checked: `main` is the default branch, so there is no working branch to compare it with."
         elif ($in.back | failed) then "Not checked: `\($in.default)` couldn't be compared with `main`."
         elif ($in.back.files // [] | length) == 0 then "`\($in.default)` has everything that is on `main`."
         else "`main` has changes that `\($in.default)` doesn't: \([$in.back.files[].filename] | .[:5] | listed)\(if ($in.back.files | length) > 5 then " and \(($in.back.files | length) - 5) more" else "" end)." end);
        "manual: merge main into \($in.default) through a pull request")
    ]
  }
