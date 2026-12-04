# Solo developer toolkit

A Claude Code plugin for one developer working with an agent on open source repositories.

It is being built. Nothing is released yet, and the pieces below land one at a time:

- **Bot-authored pull requests.** The agent commits, pushes and opens pull requests as a GitHub App you own. GitHub won't let a pull request's author approve it, so with the bot as the author you review and approve the agent's work like anyone else's, and your approval merges it.
- **Release pull requests.** Work lands on `dev`. A release is a `dev` to `main` pull request whose body becomes the release notes. The logic lives in shared GitHub Actions in this repository, so a fix reaches every repository that uses them.
- **Repository setup and audit.** Rulesets, repository settings, workflows and security settings, applied from nothing or adapted from what a repository already has.

## Development

```bash
bun install
```

```bash
bun run check
```

`bun run check` needs `shellcheck`, `actionlint`, `claude` and `eval-magic` on your `PATH`. Open pull requests against `dev`, the default branch. [AGENTS.md](AGENTS.md) has the conventions.

## License

[MIT](LICENSE)
