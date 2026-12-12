---
title: Move a setup into git by hand
description: Copy a setup's code into your repository and push it, so git owns its definitions
---

A [setup](/scarn/guides/setups/) keeps its definitions on the server. To
review and change them in pull requests instead, move them into your
repository. You need a repository set up for Scarn (`.scarn/` with
`pipeline-builder/`); see
[Commit and share your pipeline](/scarn/how-to/commit-your-pipeline/).

## 1. Copy its code

On the setup's page, select **View as code**. Copy each file into
`.scarn/pipeline-builder/`, keeping its name.

## 2. Build and push

From the repository root:

```bash
scarn pipelines build
scarn pipelines push
```

`build` writes each pipeline's `<key>.json` and each automation's
`<key>.automation.json`; `push` publishes them. For every key the setup
owned, the push prints one line, and once the last one is taken:

```text
bug-repro: now source-controlled (was setup "bug-repro")
setup "bug-repro" graduated: everything it owned is now in git
```

If you copied only some files, the setup is **Graduating** until a push
takes the rest.

## 3. Check and commit

On **Pipelines & Automations**, the badges now read **In git**, and
`scarn pipelines list` shows `git` as the owner. Commit the files with the
rest of `.scarn/`.

Moving a setup into git changes nothing a run sees: the code builds the
same definitions the setup had, so runs behave exactly as before. From now
on, change them in git and push.
