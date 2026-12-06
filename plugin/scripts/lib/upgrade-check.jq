# Turns what upgrade-check read into its report.
#
# Input: {repo, default, record, installed, latest, recorded, reviewed, steps, open_pr}.
# `latest` is "" when the toolkit's latest release couldn't be read. `recorded` is true,
# false where the repository has no record, and null when the record couldn't be read.
# `steps` is every step the plugin has, and `reviewed` the ids in the record.
#
# In the report, `steps` holds only the steps the record doesn't name. Each finding is
# {id, ok, summary, fix}. `ok` is true, false, or null when it couldn't be told from
# here. `fix` is set only when `ok` is false.

def finding($id; $ok; $summary; $fix):
  {id: $id, ok: $ok, summary: $summary, fix: (if $ok == false then $fix else null end)};
def listed: map("`\(.)`") | join(", ");
def numbers: split(".") | map(tonumber);

. as $in
| (if $in.recorded == null then []
   else [$in.steps[] | select(.id as $id | any($in.reviewed[]; . == $id) | not)] end) as $pending
| ($pending | length) as $count
| {
    repo: $in.repo,
    installed: $in.installed,
    latest: (if $in.latest == "" then null else $in.latest end),
    recorded: $in.recorded,
    open_pr: $in.open_pr,
    steps: $pending,
    findings: [
      finding("plugin-current";
        (if $in.latest == "" then null
         else ($in.installed | numbers) >= ($in.latest | numbers) end);
        (if $in.latest == "" then "Not checked: the toolkit's latest release couldn't be read, so a later one may exist."
         elif $in.installed == $in.latest then "The plugin is at \($in.installed), the latest release."
         elif ($in.installed | numbers) > ($in.latest | numbers) then "The plugin is at \($in.installed), ahead of the latest release, \($in.latest)."
         else "The plugin is at \($in.installed) and the latest release is \($in.latest), so the steps listed here may not be all of them." end);
        "manual: claude plugin update solo-developer-toolkit@solo-developer-toolkit, then start a new session"),
      finding("upgrade-steps";
        (if $in.recorded == null then null else $count == 0 end);
        (if $in.recorded == null then "Not checked: `\($in.record)` couldn't be read on `\($in.default)`."
         elif ($in.steps | length) == 0 then "The plugin has no upgrade steps."
         elif $count == 0 then "Every upgrade step has been reviewed here."
         else "\($count) upgrade \(if $count == 1 then "step is" else "steps are" end) not reviewed here: \([$pending[].id] | listed)."
           + (if $in.recorded then "" else " The repository has no record of reviewed steps." end) end);
        "file")
    ]
  }
