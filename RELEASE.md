# Releases

Work merges into `dev`, the default branch. It reaches users when a release merges `dev` into `main`: the marketplace installs the plugins from `main`.

## How it works

- **The version lives in nine manifests.** Each plugin carries `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` and `.antigravity-plugin/plugin.json`. The plugins are released together, so every release raises all nine to one version, and a test fails while they differ. The **Release guard** check fails a pull request into `main` whose version isn't newer than the latest `v*` tag.
- **A merge into `main` is the release.** `.github/workflows/release.yml` tags the merge commit `vX.Y.Z` and publishes a GitHub release.
- **The major version tag moves with each release.** Other repositories call the actions as `slowdini/developer-toolkit/actions/NAME@v0`, so a release reaches them at once.
- **Only the release makes tags.** Other repositories run whatever `v0` points at, in their release workflows and with their release tokens. A ruleset therefore keeps everyone but repository admins from creating, moving or deleting `v*` tags, the bot included, and `release.yml` makes them with an admin's token.

## Before a release

List what has to be checked by hand before a release, one item per line. `create-release-pr` reads this list and asks about each item before it proposes a version. With no list, it asks nothing.

- `bun run check:codex` passes, with the Codex CLI on `PATH`. CI doesn't run it.
- `agy plugin validate --strict` passes on each plugin's folder: `for p in plugins/*/; do agy plugin validate --strict "$p"; done`. Run without a path, it validates the repository root, which isn't a plugin, and fails. `bun run check` runs it when `agy` is on `PATH`, and CI doesn't have `agy`.

## Choosing the version

The actions in `actions/` are an interface that other repositories call. A change that removes or renames an input or an output, or changes what one means, needs a new major version, and with it a new major tag that callers move to when they choose.

Everything else follows semantic versioning as usual: a new skill, script command or action input is a minor version, and a fix is a patch.

A change to `plugins/dtk-maintainer-tools/baseline/` breaks nobody, since repositories copy those files when they are set up. Their audit doesn't show it either: it checks that a file is there, not what it says. So the change comes with an upgrade step in `plugins/dtk-maintainer-tools/upgrades/`, and the release notes name that step. [AGENTS.md](AGENTS.md#what-a-change-owes-existing-users) has the rule for every kind of change.

## Cutting a release

In a Claude Code, Codex or Antigravity session with `dtk-maintainer-tools`, ask for a release: the `create-release-pr` skill does steps 1 and 2 and stops for you at each decision. By hand:

1. Run the **Release PR** workflow with the new version, either from the Actions tab or from a shell:

   ```bash
   gh workflow run release-pr.yml -f version=X.Y.Z
   ```

   It raises the version on `dev`, pushes that commit, and opens a `dev` → `main` pull request titled "Release vX.Y.Z".

2. Replace the placeholder in that pull request's body with the release notes. The body becomes the GitHub release's notes. If the placeholder is left in, the release uses GitHub's generated notes instead.

   The notes name each upgrade step the release adds under `plugins/dtk-maintainer-tools/upgrades/`, and say what it asks of a repository. Where a step replaces an earlier one, they say so: a repository that recorded the earlier step is asked about the one that replaces it. The pull request's file list shows both.
3. Once **Checks** and **Release guard** pass, a repository admin merges the pull request. `main` takes merge commits only: a squash or rebase merge would give `main` commits that `dev` doesn't have, and the next release pull request would conflict.
4. `release.yml` tags `vX.Y.Z`, publishes the release and moves the major version tag. It fails instead when `vX.Y.Z` exists already without a release, or at a commit that isn't the merge or one before it: someone made that tag another way. Check what it points at, delete it, and run the job again.

Afterwards, `plugins/dtk-maintainer-tools/scripts/release-check` reports whether each of those steps happened.

`dev` doesn't need `main` merged back into it afterwards. `main` only gains merge commits, whose content `dev` already has.

## Hotfixes

To ship a fix without releasing everything on `dev`:

1. Branch `hotfix/<name>` from `main`.
2. Make the fix and raise the version in all nine manifests in the same branch.
3. Open a pull request into `main`. A repository admin reads it and merges it. No rule asks for an approval here, and a pull request can change the workflows its own checks run from, so this is the only review the fix gets. The release is tagged as usual.
4. Bring the fix and the new version back into `dev`: branch from `main`, open a pull request from that branch into `dev`, and merge it with a merge commit, so the next release pull request doesn't conflict. The ruleset on `dev` wants an approval from someone other than whoever pushed the branch. Where an agent works as a GitHub App bot, have the bot push the branch and open the pull request, and approve it yourself. Where nobody else can approve it, merge it past the rules yourself: `gh pr merge <number> --merge --admin`.

A hotfix that asks something of existing users adds its upgrade step in the same branch, as any pull request does. Its number may repeat one that `dev` already uses: steps are told apart by their whole name.

## What the flow depends on

`plugins/dtk-maintainer-tools/scripts/repo-audit` checks all of this but the ruleset on release tags and `RELEASE_TOKEN`, which only this repository needs, and `repo-apply` sets up the other rulesets.

- **Default branch:** `dev`.
- **Ruleset on `dev`:**
  - Requires a pull request with one approval, and the **Checks** status check.
  - Blocks force pushes and deletion.
  - Repository admins can bypass it, which lets the Release PR workflow push its version commit.
- **Ruleset on `main`:**
  - Requires a pull request merged with a merge commit, and the **Checks** and **Release guard** status checks.
  - Blocks force pushes and deletion.
  - Nobody can bypass it.
- **Ruleset on who updates `main`:**
  - Only repository admins can merge into `main`. The ruleset above asks for no approval, because the release pull request is opened with the owner's token and nobody can approve their own pull request. Without this ruleset, anyone with write access could release by merging a pull request of their own, a GitHub App bot included.
  - Admins are exempt from this ruleset and from nothing else, so their merge still waits for the checks.
- No ruleset requires a branch to be up to date before merging.
- **`RELEASE_PR_TOKEN` secret:** a fine-grained personal access token limited to this repository, with read and write access to Contents and Pull requests, kept as a secret of the `release-pr` environment. Only `dev` may deploy to that environment, so a workflow pushed to any other branch can't read the token. The Release PR workflow pushes and opens its pull request with it, because pushes and pull requests made with the default `GITHUB_TOKEN` don't trigger CI.
- **`RELEASE_PR_TOKEN_EXPIRES` variable:** the date the token runs out, as `YYYY-MM-DD`. GitHub doesn't show a secret's expiry, so this is what warns before the release workflow stops working. Set it again whenever the token is renewed.
- **Ruleset on release tags:** creating, updating and deleting tags that match `v*` is restricted, and repository admins can always bypass it. GitHub Actions can't be put on that bypass list in a repository that a user owns, and wouldn't help: the bot can push a workflow to a branch of its own, and that workflow's `GITHUB_TOKEN` would bypass the rules too.

  ```bash
  gh api -X POST repos/slowdini/developer-toolkit/rulesets --input - <<'JSON'
  {"name": "release tags", "target": "tag", "enforcement": "active",
   "conditions": {"ref_name": {"include": ["refs/tags/v*"], "exclude": []}},
   "bypass_actors": [{"actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always"}],
   "rules": [{"type": "creation"}, {"type": "update"}, {"type": "deletion"}]}
  JSON
  ```

- **Immutable releases:** a published release's tag can't be moved, and its name can't be used again once the release is deleted. `repo-apply security` turns this on.
- **`RELEASE_TOKEN` secret:** a token of a repository admin, kept as a secret of the `release` environment, which only `main` may deploy to. `release.yml` creates the `vX.Y.Z` tag, publishes the release and moves `v0` with it, past the ruleset on release tags. It needs the same access as `RELEASE_PR_TOKEN` and may be the same token, in which case `RELEASE_PR_TOKEN_EXPIRES` covers it too. Set it in your own terminal:

  ```bash
  gh secret set RELEASE_TOKEN --env release
  ```
