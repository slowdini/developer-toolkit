# What a repository's workflows can report. repo-audit and repo-apply include this file.

# The names a status check from these workflows can have: every `name:` and every job
# id. Input: the workflows as an object, file name to text. It reads the text line by
# line and takes more than the job names, which suits its use: telling whether a
# required check has any job that could report it.
def job_names:
  [.[] | split("\n")[]
    | (capture("^\\s+name:\\s*[\"']?(?<n>[^\"'#]+?)[\"']?\\s*(#.*)?$").n),
      (capture("^  (?<n>[A-Za-z0-9_-]+):\\s*$").n)];
