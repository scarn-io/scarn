---
title: Repo access
description: Where a run's git credentials come from, the repo grant that lets it push, and who can claim it
---

A run reads and writes your project's repo with a git credential. This page
covers where that credential comes from, what lets a run push, and which
workers may pick it up.

## Credential sources

A worker picks the source with
[`SCARN_GIT_CREDENTIAL_SOURCE`](/scarn/guides/workers/#git-credentials):

| Source    | Where the credential comes from                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------- |
| `project` | A short-lived token from the project's [GitHub App](/scarn/how-to/integrations/#connect-the-github-app), about an hour. |
| `host`    | The worker machine's own git credentials, as `git` on that machine uses them.                                           |
| `auto`    | `project` when the project's GitHub App covers the run's repo, otherwise `host`. The default.                           |

The source covers everything the worker does with git: cloning, the local
cache, pushing the work branch, and git inside the dev container.

With `project`, a repo the App doesn't cover gets no credential. Clone a
private repo that way and the run fails, so leave `auto` on a laptop that
also works on other repos.

`project` needs the App's **Contents: read and write** permission. An
installation created before Scarn asked for it keeps its old permissions
until an owner approves the request in GitHub; until then `auto` uses
`host`. The App's card under **Settings → Integrations** shows the repos runs
can read under **Repo access** and links to the approval.

## What a token can do

A `project` token reaches only the repos the project's App covers, with
Contents and nothing else: no workflows, pull requests or settings.

- **Read:** every run may read every repo the App covers (submodules, git
  dependencies). No grant is needed.
- **Write:** only the project's own repo, and only when the run's Task holds
  the [repo grant](#the-repo-grant) and the worker's owner has `code:write`.
  Both are checked on every token request, so removing someone's role stops
  their worker's next push.

Commit authors don't change. GitHub shows the push itself as made by the App.

## The repo grant

A Task without the repo grant reads only. A Task holds it from the start
when:

- its step uses [`Repo.readWrite()`](/scarn/guides/steps/#repo-access), in a
  pipeline or on its own;
- it's a chat with "Agent can push" on, and the person who started it has
  `code:write`. A chat started by someone without it, or from Slack, starts
  read-only.

A Task keeps the grant for its retries and follow-ups, so a chat that got it
keeps it for the rest of the conversation. A grant never changes during a
run.

## Who needs `code:write`

`code:write` is a project permission. The built-in **Write** and **Admin**
roles have it; **Read** doesn't. You need it to:

- **Start a `readWrite` step or pipeline.** Without it the start is refused
  with `CODE_WRITE_REQUIRED` (403).
- **Enable an automation or schedule that runs one.** It's checked again
  each time the automation fires; if whoever enabled it has lost
  `code:write`, the fire fails with `CODE_WRITE_REQUIRED` and names who must
  enable it again.
- **Approve the repo grant** when an agent
  [asks for it](/scarn/how-to/let-an-agent-ask-for-access/#ask-to-push).
- **Claim a run whose Task holds the repo grant.** A worker whose owner lacks
  it skips those runs, and they wait for another worker. The Task page says
  "Waiting for a worker whose owner can write code" when one waits longer
  than usual. Any `code:write` holder's worker can claim it, not only the
  person who started or approved it.

## Branch protection

Scarn doesn't decide which branches a run may push to. A chat that can push
can push any branch of the project's repo, `main` included, and the prompt
only asks it not to. Protect your base branch with GitHub's branch
protection or rulesets.

:::caution[Don't let the App bypass protection]
Don't put the Scarn GitHub App on a protected branch's bypass list. Pushes
with a `project` token come from the App, so a bypass lets every run that
holds the repo grant push past your rules.
:::

## Submodules

Under `project`, submodules are read-only. A submodule the App covers is
fetched with a read token; one it doesn't cover gets no credential (`auto`
falls back to `host` on a machine that has one). Pushing a submodule branch
is refused: a `readWrite` step that changes a submodule follows its
`onPushFailure`, and a chat agent can't push one. Writing to submodules is
tracked in
[scarn-platform#292](https://github.com/scarn-io/scarn-platform/issues/292).
