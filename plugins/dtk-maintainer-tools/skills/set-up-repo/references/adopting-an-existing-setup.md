# Adopting an existing setup

A repository that already has rules rarely matches the baseline's shape. Find
the situation below and follow it. Each one ends in a decision for the user or
in a `repo-apply` command that runs cleanly.

## Rulesets aren't available

`rulesets-available` is `false`, and `repo-apply ruleset` says the repository
needs a paid plan. A private repository on a free plan has no rulesets, no
required reviews and no auto-merge, so nothing can make a pull request wait for
an approval.

Tell the user the two ways to get layer A: make the repository public, or move
its owner to a plan that has rulesets for private repositories. That is their
call. Until then:

- Pull requests still go out, and the user still reviews them. Nothing stops
  a merge without a review.
- `repo-apply flags` turns on deleting merged branches and leaves auto-merge
  off.
- `repo-apply security` turns on Dependabot alerts and security updates. It
  skips secret scanning, which needs a paid plan on a private repository.

## Classic branch protection

`classic-protection` is `false`: a branch has the older kind of protection.
It applies on top of the rulesets, and the audit sees only that it exists, not
what it requires.

1. Apply the rulesets first and audit again.
2. Give the user the manual fix: remove the classic rule under Settings,
   Branches.

Don't remove it yourself. While it is there, it can require things the audit
can't see, such as branches being up to date. Say so if a pull request stays
blocked after the audit is clean.

## One ruleset covers both `dev` and `main`

`repo-apply` refuses with "covers `main` as well as `dev`". The two branches
need different rules: `dev` takes an approval and lets admins bypass, `main`
takes neither.

The user changes which branches the ruleset covers under Settings, Rules,
Rulesets, so that it leaves out one of the two. Keep it on the branch whose
rules it mostly holds. Then run the piece again: the branch that is left
without a ruleset gets a new one. Until that piece has run, the branch that
was left out has none of the old ruleset's rules. Say so.

## More than one ruleset covers the branch

`repo-apply` refuses and lists them. Show the user the list and ask which one
should carry the baseline, then run the piece again with `--ruleset ID`.
`--ruleset` takes only a ruleset that already covers the branch.

The other rulesets keep applying. The audit judges all the rules on a branch
together, so audit again afterwards.

## A ruleset has the baseline's name and doesn't cover the branch

`repo-apply` refuses with "there already is a ruleset named". A ruleset called
`default branch` or `main` covers other branches, often because the default
branch changed after it was made. The user renames it, or changes the branches
it covers, under Settings, Rules, Rulesets. Then run the piece again.

## The ruleset has rules of its own

`repo-apply` changes a ruleset, it doesn't replace it. It keeps what the
baseline has no opinion on: other rule types, other settings of the rules it
touches and the checks that are already required. The dry run lists every
change it would make, and that list is complete.

The pieces have opinions on different things:

- `ruleset default` keeps a higher approval count and the other entries of the
  bypass list. It stops requiring branches to be up to date.
- `ruleset main` sets the approval count to 0 and empties the bypass list. The
  owner opens a release pull request and can't approve their own, and a release
  must not skip its checks.
- `ruleset main-updates` exempts repository admins and keeps the people, teams
  and roles the user put on the bypass list. It takes off apps, deploy keys and
  the write role, because each of them lets anyone with write access release.
  The dry run names what it takes off.

Three lines of a dry run say that a change reaches further than it looks. Read
each one to the user:

- "these changes apply to every branch this ruleset covers". An approval rule
  on a ruleset for many branches requires a pull request for each of them,
  the agent's working branches included.
- "enforcement becomes active, which puts the rules it already has into force".
  The ruleset was switched off. A check it requires that nothing reports any
  more would block every pull request.
- "bypass list: emptied".

## `ruleset main` refuses rules that no release could pass

The ruleset on `main` has a linear history rule, a rule that restricts
updates, or a required code owner review. With an empty bypass list, no
release pull request could merge. The user removes the rule under Settings,
Rules, Rulesets, or decides that `main` keeps it and the release flow isn't
for this repository.

A rule that restricts updates isn't wrong on `main`. It belongs in a ruleset
that has no other rule, so that the admins who may skip it still need the
checks. Once the user has removed it from this one,
`repo-apply ruleset main-updates` creates the other.

## `ruleset main-updates` refuses a ruleset with other rules

A ruleset named `main updates` has more rules than the one that restricts
updates. Admins become exempt from everything in it, so `repo-apply` doesn't
take it. The user renames it or moves its other rules to the ruleset on `main`,
under Settings, Rules, Rulesets. Then run the piece again.

## The repository doesn't allow merge commits

`ruleset main` refuses and prints the command that allows them. It is the
user's to run. The audit reports the same under `main-merge-commits-only`.

## A required check has another name

`ruleset default` keeps the checks that are already required and adds the ones
named with `--check`. It refuses a name that no workflow job on the default
branch reports, because that check would stay pending and nothing could merge.
Take the name from the workflow file, as the skill describes.

The guard reads the workflow files line by line. If it refuses a name that
shows up among the checks of a finished pull request, the workflow is laid out
in a way it can't read. Tell the user. They can add the check under Settings,
Rules, Rulesets.

The audit's `check-names` finding leaves out a check that is tied to another
service, such as a CI provider's GitHub App.

## Workflows that lean on the default token

`repo-apply security` makes the default workflow token read-only and stops
workflows creating or approving pull requests with it. Its dry run names the
workflows that set no `permissions:`.

Read those workflows before the user agrees. One that pushes, comments or
creates a release with `GITHUB_TOKEN` needs a `permissions:` block afterwards,
and one that opens pull requests with it needs a token of its own. Offer the
`permissions:` blocks as part of the pull request.

`repo-apply security` turns on all of its settings together. If the user wants
the others without this one, they change those under Settings themselves.

## GitHub didn't answer

`repo-apply` says it couldn't read something and that nothing was changed, or
an audit finding says "Not checked" and to run the audit again. Run it again.
If it keeps failing, report the message. Don't treat the missing answer as a
setting that is off, and don't apply a fix for it.

## Auto-merge is on and no approval is required

`auto-merge` is `false` with a summary that says pull requests merge as soon as
their checks pass. The fix is `repo-apply ruleset default`, not `flags`. Tell
the user that, until the ruleset is in place, any pull request with auto-merge
set merges without them.

## The default branch is `main` and there is no `dev`

Layer A works on `main` as it is. Every layer B finding is `false`, which only
says that the repository doesn't release through a `dev` to `main` pull
request. Report that in one line and don't list its findings as problems. If
the user asks for that flow, follow
[setting up the release flow](release-flow.md).

## The repository has other release tooling

It releases with release-please, semantic-release, changesets or workflows of
its own. Layer B describes a different release flow, and the two don't mix.
Report layer B's findings in one line and leave the release tooling alone.
Replacing it with the `dev` to `main` flow is a decision the user makes on its
own, not a finding to fix.

## The user isn't an admin

`repo-apply` refuses, and the audit reports the admin-only settings as not
checked. Someone with admin rights has to run it.

## An organization's rulesets

Rules from an organization-level ruleset count in the audit, because they
apply to the branch. `repo-apply` never changes them. If one of them is the
reason a finding is `false`, that is a change for the organization's owner.
