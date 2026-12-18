# A failing base branch

Read this from section 4 of the skill when the watch's report lists checks in
`base.failed`, or when a failing log has a line
`Checking HEAD merged with BASE@SHA, attempt N`.

A pull request's checks test its branch merged with the base as the base was
when they ran. Two pull requests that each pass can merge and break the base
together. Every open pull request's checks then fail with it, and a fix made
in one of them hides the break and puts unrelated work into that pull
request.

## The base fails the same way

`base.failed` lists the checks that failed on the commit the base branch is
at, `base.oid`, in runs that a push started there: the runs after a merge.
Read them before the pull request's own logs.

1. Read the base's log: `gh run view RUN_ID --log-failed`, with each `run_id`
   of `base.failed`.
2. Read the pull request's failing log and compare. A failure the base has
   too, the same test or step failing the same way, is the base's.
3. Find the merge that broke the base. `gh run view RUN_ID --json workflowName`
   names the run's workflow, and this lists its runs on the base, newest
   first:

   ```sh
   gh run list --branch BASE --event push --workflow "WORKFLOW" --limit 20 --json conclusion,displayTitle,headSha,url
   ```

   The oldest failure after the last success is the merge that broke it. Its
   `displayTitle` names the pull request it merged.
4. Fix nothing for that failure here, push nothing for it and rerun nothing.
   Report that the base is broken, by which merge, with that run's URL, and
   that the fix is a pull request of its own or a revert of that merge, which
   the user decides. That report is no escalation and no PAUSE: nothing in
   this pull request waits on the user's answer.

A failure the base doesn't have is the pull request's own: go on with section
4 of the skill for it, in the same pass. `base.failed` can also list a job
that isn't a test, such as one that runs other pull requests' checks again:
compare its log the same way.

When the only failures were the base's, section 8 watches again at once with
`--ignore base-failed`, and the watch waits while the base is red. Where the
project runs every open pull request's checks again after each merge into the
base, the merge that fixes the base clears this pull request's check without
a push. Otherwise the watch reports `checks-failed` once the base passes and
this pull request still fails.

## The failure needs the base's newer commits

Where the project's checks merge the current base in as they run, the failing
log has a line:

```text
Checking HEAD merged with BASE@SHA, attempt N
```

The run tested the head merged with the base at `SHA`, which can be newer than
anything the branch has. An attempt above 1 is a run that ran again after the
base moved, with no push. Such a run can fail where the branch alone passes.

1. `git fetch origin`, then `git log --oneline HEAD..SHA` lists the base's
   commits that the branch lacks.
2. When the failure is in code those commits changed, or in this pull
   request's code that uses what they changed (a renamed function, a moved
   file, a changed signature), it is a conflict that git didn't see. Handle it
   as `DIRTY` in section 3: merge `origin/BASE` here, then fix the failure on
   top of the merge and run the project's checks.
3. The push needs a new approval: tell the user that the reviewer approves
   again, because the base changed under the pull request. When it is
   approved, section 6 PAUSEs with the diff before the push.

When the failure has nothing to do with those commits, it is the pull
request's own: go on with section 4 of the skill.
