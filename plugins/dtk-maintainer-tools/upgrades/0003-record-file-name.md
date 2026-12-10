---
title: Give the record of reviewed steps its new name
optional: false
---

## Applies to

A repository that has `.github/solo-developer-toolkit.json`. That was the record's name before 0.4.0, when the toolkit was called solo-developer-toolkit.

## Check

The step is in place when the repository has no `.github/solo-developer-toolkit.json`.

## Do

Rename the record to `.github/developer-toolkit.json`, keeping every id it names:

```sh
git mv .github/solo-developer-toolkit.json .github/developer-toolkit.json
```

Where `.github/developer-toolkit.json` is there too, put the ids of both files in it, each once, and delete `.github/solo-developer-toolkit.json`. `upgrade-check` reads the earlier name only where the repository has no file by the new one, so an id left behind in the earlier file would count for nothing.
