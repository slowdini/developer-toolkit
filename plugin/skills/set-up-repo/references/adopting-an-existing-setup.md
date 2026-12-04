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

- The bot still opens pull requests, and the user still reviews them. Nothing
  stops a merge without a review.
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

The user narrows the ruleset to one of the branches under Settings, Rules,
Rulesets. Keep it on the branch whose rules it mostly holds. Then run the piece
again: the branch that is left without a ruleset gets a new one.

## More than one ruleset covers the branch

`repo-apply` refuses and lists them. Show the user the list and ask which one
should carry the baseline, then run the piece again with `--ruleset ID`.

The other rulesets keep applying. The audit judges all the rules on a branch
together, so audit again afterwards.

## The ruleset has rules of its own

`repo-apply` changes a ruleset, it doesn't replace it. It keeps what the
baseline has no opinion on: other rule types, other settings of the rules it
touches, a higher approval count, existing required checks and the other
entries of a bypass list. The dry run lists every change it would make, and
that list is complete.

## A required check has another name

`ruleset default` keeps the checks that are already required and adds the ones
named with `--check`. It refuses a name that no workflow job reports, because
that check would stay pending and nothing could merge. Take the name from the
workflow file, as the skill describes.

## Auto-merge is on and no approval is required

`auto-merge` is `false` with a summary that says pull requests merge as soon as
their checks pass. The fix is `repo-apply ruleset default`, not `flags`. Tell
the user that, until the ruleset is in place, any pull request with auto-merge
set merges without them.

## The default branch is `main` and there is no `dev`

Layer A works on `main` as it is. Every layer B finding is `false`, which only
says that the repository doesn't release through a `dev` to `main` pull
request. Report that in one line and don't offer to change it.

## The clone uses an SSH remote

`remote-https` is `false`. Git acts as the bot only for a plain
`https://github.com/OWNER/REPO` remote, with the owner spelled as it is in the
bot's config. The fix changes this clone only.

After it, the user's own terminal pushes over HTTPS too. If they have only ever
used SSH, they need a credential for it: `gh auth setup-git` sets one up.

## The repository has other release tooling

It releases with release-please, semantic-release, changesets or workflows of
its own. Layer B describes a different release flow, and the two don't mix.
Report layer B's findings in one line and leave the release tooling alone.

## The user isn't an admin

`repo-apply` refuses, and the audit reports the admin-only settings as not
checked. Someone with admin rights has to run it.

## An organization's rulesets

Rules from an organization-level ruleset count in the audit, because they
apply to the branch. `repo-apply` never changes them. If one of them is the
reason a finding is `false`, that is a change for the organization's owner.
