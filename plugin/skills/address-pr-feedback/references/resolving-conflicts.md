# Resolving merge conflicts

Read this when merging the base branch into the pull request's branch
conflicts.

## The rule

**Keep what the branch set out to do. Don't pick a side.**

A conflict means the base changed the same lines the branch changed. The
question is almost never which version is right. It is what the branch was
trying to do, and how to say that on top of the base's version.

So the resolution is usually neither side as it stands. It is the branch's
change applied again to the base's code. Taking one side whole is how a sync
silently reverts someone's work.

Know what the branch is for before resolving anything. The pull request's
title and description and `git log "origin/$BASE..HEAD" --oneline` say it.

During a merge, `--ours` is the pull request's branch and `--theirs` is the
base being merged in. Prefer editing the file to using either. The conflicted
files:

```sh
git diff --name-only --diff-filter=U
```

## By kind of file

| Kind | Resolution |
|---|---|
| Lock file (`bun.lock`, `package-lock.json`, `Cargo.lock`, `poetry.lock`) | Never merge by hand. Take the base's version, regenerate with the project's package manager, and commit the result. |
| Generated output (build results, snapshots, compiled schemas) | Take the base's version and run the generator again. |
| Changelog or version file | Take the base's version and add the branch's entry again in the right place. Version numbers belong to the release, not to this sync. |
| Import block | Almost always both: keep each side's imports, drop duplicates, sort the way the project sorts. Then check that every import is still used. |
| The same function, edited on both sides | Read both changes, work out what each was for, and write the version that does both. If both can't be true, escalate. |
| The base deleted a file the branch changed | Escalate. Someone has to decide whether the branch's work still has a home. |

## Escalate instead of guessing

Stop and record an escalation when:

- both sides changed the same behavior on purpose, and they disagree
- resolving needs an understanding of a part of the system that neither the
  pull request nor the base's history explains
- the conflict is in a file the branch never meant to touch
- you resolved it twice and the project's checks still fail

A good escalation names the file, what each side intended, and why the two
can't be combined mechanically.

## Before committing the merge

A resolved conflict is the likeliest place for this work to break something
new:

```sh
git diff --check                      # no conflict marker left staged
git grep -n -E '^(<<<<<<<|>>>>>>>) '  # none left in a tracked file
```

Then run the project's own checks. A resolution that compiles is not yet a
correct one: if the conflicted code has tests, run those and read what they
assert.
