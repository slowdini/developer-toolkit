# What a repository's workflows report and call. repo-audit, repo-apply and
# release-check include this file.
#
# It reads the YAML line by line, which is enough for a workflow laid out the usual
# way: each job a key of its own under `jobs:`, and what belongs to it indented below.

def indent: capture("^(?<i> *)").i | length;

# A plain or quoted YAML value, without the comment after it.
def scalar:
  if test("^\"") then (capture("^\"(?<v>[^\"]*)\"").v // .)
  elif test("^'") then (capture("^'(?<v>[^']*)'").v // .)
  else sub("\\s+#.*$"; "") | sub("\\s+$"; "") end;

# The jobs of one workflow, from its text. `name` is what a job reports under: its
# `name:`, or its id when it has none. `calls` marks a job that runs another workflow,
# `matrix` one that runs once per combination.
def jobs:
  [split("\n")[] | sub("\r$"; "") | select(test("^\\s*(#.*)?$") | not)] as $lines
  | ($lines | map(test("^jobs:\\s*(#.*)?$")) | index(true)) as $start
  | if $start == null then [] else
      $lines[$start + 1:]
      | (map(test("^\\S")) | index(true)) as $end
      | (if $end == null then . else .[:$end] end)
      | if length == 0 then [] else
          (.[0] | indent) as $depth
          | reduce .[] as $line ([];
              if ($line | indent) == $depth then . + [{head: $line, body: []}]
              elif length > 0 then .[-1].body += [$line]
              else . end)
          | map(
              (.head | capture("^ *[\"']?(?<id>[A-Za-z0-9_-]+)[\"']?\\s*:").id // null) as $id
              | select($id != null)
              | (if (.body | length) == 0 then 0 else (.body[0] | indent) end) as $inner
              | [.body[] | select(indent == $inner)] as $own
              | {
                  name: (first($own[] | capture("^ *name:\\s*(?<v>\\S.*)$").v | scalar) // $id),
                  calls: any($own[]; test("^ *uses:")),
                  matrix: any($own[]; test("^ *strategy:"))
                })
        end
    end;

# Whether one of these jobs can report a check named $context. A job that calls another
# workflow reports as "its name / the called job", and a matrix job with its values in
# brackets after the name. What follows the name can't be told from here in either case,
# nor can a name that is worked out when the job runs.
def reports($context):
  any(.[]; .name as $name
    | if .calls then ($context | startswith($name + " / "))
      elif ($name | test("\\$\\{\\{")) then ($context | startswith($name | split("${{")[0]))
      elif .matrix then ($context == $name or ($context | startswith($name + " (")))
      else $context == $name end);

# Whether a workflow's text calls the toolkit's shared action $action, from the
# toolkit's repository or, in that repository itself, from its own folder.
def uses($action): test("(solo-developer-toolkit|\\.)/actions/" + $action + "@?");

# Input: the workflows as an object, file name to text. Output: the file names of those
# that call `publish-release`, which makes them the ones that publish a release. Nothing
# starts such a workflow by name, so it may have any: another tool may own `release.yml`.
def publishing: [to_entries[] | select(.value | type == "string" and uses("publish-release")) | .key] | sort;

# Input: the workflows as an object, file name to text. Output: those of the check
# names in $contexts that no job reports.
def unreported($contexts):
  [.[] | jobs[]] as $jobs
  | [$contexts[] | select(. as $context | $jobs | reports($context) | not)];
