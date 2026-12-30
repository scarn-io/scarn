---
title: Start automations from GitHub
description: Triage failed CI, review pull requests, or handle raw issue events with the GitHub App
---

Connect the [GitHub App](/scarn/how-to/integrations/#connect-the-github-app)
to the project's repository. Token integrations cannot receive events.
An installation owner must approve any requested permission updates; self-hosters
must also configure the [App subscriptions](/scarn/self-hosting/github-app/#permissions).

To run CI itself on Scarn, see [Run CI on your workers](/scarn/how-to/run-ci-on-your-workers/).

## Triage failed CI

Save `.scarn/pipeline-builder/github-ci.ts`, targeting your own pipeline:

```typescript
import { all, concat, defineAutomation } from "@scarn/sdk/automations";
import { onWorkflowFailed } from "@scarn/sdk/library/github";
import { endsWith, not, startsWith } from "@scarn/sdk/pipelines";
import triageCi from "./triage-ci";

export default defineAutomation({
  key: "github-ci",
  scope: "project",
  rules: [
    onWorkflowFailed({
      workflow: "test",
      conversation: (r) =>
        concat("gh:branch:", r.event.payload.workflow_run.head_branch),
      when: (r) => all(
        not(startsWith(r.event.payload.workflow_run.head_branch, "scarn/")),
        not(endsWith(r.event.payload.sender.login, "[bot]")),
      ),
      to: (r) => triageCi({ run: r.event.payload.workflow_run }),
    }),
  ],
});
```

Use the workflow's **name**, not its filename. The helper emits a normal
`integrations.github.workflow_run` rule filtering action `completed`,
conclusion `failure`, and name `test`. It adds no implicit self-trigger guard:
the explicit `when` above excludes Scarn branches and bot senders.
Adjust it to your repository's policy.

```bash
scarn pipelines push
scarn automations enable github-ci
```

The pipeline runs without a work item. See [GitHub events](/scarn/guides/automations/#github-events)
for limits, delivery diagnostics, concurrency and conversation behavior.

## React to a pull request

Use this rule inside a project automation, importing `onEvent`, `all` and
`equal` from `@scarn/sdk/automations`, and your own `reviewPr` pipeline:

```typescript
onEvent({
  key: "review-pr",
  event: "integrations.github.pull_request",
  routes: [{
    when: (r) => all(
      equal(r.event.github.action, "opened"),
      equal(r.event.payload.pull_request.base.ref, "main"),
    ),
    to: (r) => reviewPr({ pr: r.event.payload.pull_request }),
  }],
});
```

`event` can also be written `githubApp.events.pull_request`, imported from
`@scarn/sdk/connectors`: it's the same string. To answer on the pull
request, have the step call the
[`githubApp` connector](/scarn/guides/steps/#call-github-as-the-app).

On public repositories, add trust restrictions before allowing untrusted PR
content to launch privileged work.

## Raw issues or work items?

Choose **one** intake path for the same work:

- `integrations.github.issues`: raw GitHub payload, no work item. Filter action
  `opened` and `payload.issue.author_association`; the [guide](/scarn/guides/automations/#public-repositories-and-self-triggering)
  shows a trusted-author rule.
- `workItem.created`: the existing mirrored issue has become a durable work item.
  Keep your existing work-item automation when you need that lifecycle.

Issue mirroring is **unchanged**. Adding a raw issue rule does not disable sync
or `workItem.created`. Enabling both intake paths can start two independent
runs for one opened issue.
