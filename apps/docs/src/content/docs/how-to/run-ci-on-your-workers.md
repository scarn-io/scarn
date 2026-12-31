---
title: Run CI on your workers
description: Run your CI commands on your own workers for every push, and require the result as a GitHub check
---

The **GitHub CI** Library entry runs your commands on the latest commit of each
push and reports a check on GitHub.

## Before you start

- [Connect the GitHub App](/scarn/how-to/integrations/#connect-the-github-app)
  to the project, linking only the project's own repo. Pushes to other linked
  repos get a failed check.
- An installation owner approves **Checks: write**. Self-hosters also
  [subscribe the App](/scarn/self-hosting/github-app/#events) to **Check
  suite** and **Check run**.
- [Start a worker](/scarn/guides/workers/#start-a-worker).
- Your [dev container](/scarn/how-to/devcontainer/) has your tools, plus Bun
  or Node.

## Install it

[Add **GitHub CI** from the Library](/scarn/how-to/add-from-the-library/),
set its options, select **Apply options**, then **Save**:

- `commands`: a JSON list, such as `["bun install", "bun test"]`.
- `checkName`: the check's name, `Scarn CI` by default.
- `branches`: run only for these. Empty means all.
- `runtime`: the dev container by default.
- `timeoutSeconds`: the limit for the whole step, 3600 by default.

One install makes one check. For separate Lint and Test checks, install it
twice, with different keys and `checkName`s.

`AUTOMATION_EVENT_NOT_GRANTED` on save means Scarn has no record that the
installation approved the event or its permission. It's saved, but may not
start until an owner approves.

## Push a commit

When a worker picks up the push, the check appears in progress, linked to the
run. It ends passed, failed or timed out. Commands run in order and stop at
the first failure. The run's log and its `commands.log` artifact have the
full output, even after a failure.

:::caution[Don't print secrets]
When a command fails, the last 50 lines of its output, and up to 20 earlier
lines that look like failures, go to GitHub **unmasked**. Anyone who can read the repo can read them. Commands can print
dev container variables, files and git credentials.
:::

To block merges, require the check by its `checkName` in GitHub's branch
protection. To run it again, select **Re-run** on the check, or **Re-run all
checks**.

## Move from Actions

Copy each `run:` line into `commands`:

```yaml
steps:
  - uses: actions/checkout@v4
  - uses: oven-sh/setup-bun@v2
  - run: bun install
  - run: cd web && bun test
```

```json
["bun install", "cd web && bun test"]
```

The commit is already checked out. Tools come from the dev container, not
`setup-*` actions. Each command is a new `sh -e`, not Bash, so `cd` and
`export` don't carry over.

## Limits

- **No worker online:** no check appears; a required one stays "Expected".
- **Stuck in progress:** cancelling a run, or failing to report its result,
  leaves the check open. Re-run it from GitHub.
- **Forks:** pushes to forks don't run. If the check is required, a
  maintainer must push the branch to your repo.
- **Rapid pushes:** every push runs, three at a time, with up to 100 waiting.
  Newer pushes don't cancel older runs.
- **Submodules:** they start empty. Run `git submodule update --init`, with
  [access to them](/scarn/guides/workers/#private-submodules-and-dependencies).
- **Managed runtimes:** they have no git.
- **Background processes:** one that keeps its output open holds the step
  until the time limit.
