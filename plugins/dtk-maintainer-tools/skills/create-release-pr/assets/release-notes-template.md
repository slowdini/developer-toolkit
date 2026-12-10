# Release notes template

Read this when drafting the body of a release pull request.

The body is the release: when the pull request merges, the release workflow
copies it into the GitHub release's notes. Write for someone reading the
release page, not the commit log.

## Structure

```markdown
## Release notes

### Highlights

- One narrative bullet per theme: what changed and why it matters to a user.

### Behavior changes to know about

- Observable deltas: changed defaults, renamed output, compatibility notes.

### Fixes

- Bugs fixed: the observable symptom, then the cause.

### Internal changes

- Refactors, test and infrastructure work.
```

## Authoring rules

- Leave no placeholder in the final body: not the `<!-- release-notes:todo -->`
  line the workflow put there, and no other comment. While that marker is in
  the body, the release gets GitHub's generated notes instead of these.
- Omit any section that would be empty. Highlights may be the only section.
- Group by theme, not by commit order: work that spans five commits is one
  bullet.
- Write prose that explains impact ("runs that silently degraded are now
  visible as validity warnings"), not restated commit messages ("add
  permission-denial detection").
- Never mention merge commits, merges of `main` back into `dev`, or version
  bump commits. They carry nothing a user reads for.
- Fixes name the symptom a user could observe first, then the cause.
- Internal changes are one line each, safe for a reader to skim.
