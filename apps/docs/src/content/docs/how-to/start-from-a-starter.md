---
title: Start from a starter
description: Turn on a ready-made pipeline from the dashboard, why it asks before it posts, and how to remove that question
---

A starter is a ready-made pipeline and the
[automation](/scarn/guides/automations/) that routes work items to it. You
pick one in the dashboard and save it; there's nothing to install.

## Pick one

In your project, open **Pipelines & Automations** and select
**New with AI**. Pick a starter:

| Starter                       | Runs on                         | Asks you                                    |
| ----------------------------- | ------------------------------- | ------------------------------------------- |
| Reproduce incoming bugs       | A new issue labelled `bug`        | _Post the fix proposal?_                    |
| Root-cause production errors  | A new issue labelled `sentry`     | _Post the report?_                          |
| Triage CI failures            | A new issue labelled `ci-failure` | _Label as flaky?_ or _Push a fix branch?_ |

You see its graph before you save. Select **Save**: the steps, the pipeline
and the automation are stored and turned on at once. If a pipeline with the
same key already exists, choose **Replace** or **Rename**. To turn it off
later, disable the automation on **Pipelines & Automations**.

Steps that work in your code still need a [worker](/scarn/guides/workers/)
to run them.

## Why it stops and asks

Every starter does its investigating first, with a read-only copy of your
repository. Before anything leaves the run, such as a comment, a label or a
pushed branch, it stops at a [decision](/scarn/guides/pipelines/#decisions).

The decision waits in the Inbox of whoever saved the starter, and they're
notified. Pick **Post it** (or **Label it**, **Push a fix**) to go on, or
**Skip** to end the run with nothing posted. You can also see open decisions
with `scarn inbox`.

That way the agent's work reaches your issue tracker or repository only after
a person has checked the evidence.

## Remove a gate from the CLI

Once you trust a starter, you can let it post without asking. The pipeline
lives on the server, so pull its document, edit it, and publish it again.

```bash
scarn pipelines pull --key bug-repro
```

In `bug-repro.json`, delete the decision node (here `review`) and point the
route that led to it at the step it guarded:

```json
"test": {
  "kind": "step",
  "title": "Write a failing test",
  "step": "write-bug-failing-test",
  "next": { "routes": [{ "to": "fix" }] }
}
```

Also delete any end node that only the decision led to (here `skipped`);
a node nothing reaches is a validation error.

Check it, then publish it as the pipeline's next version:

```bash
scarn pipelines validate bug-repro.json
scarn pipelines publish bug-repro.json
```

`validate` prints a `PIPELINE_UNGATED_SIDE_EFFECT` warning for the step you
ungated. That's expected: it tells you a step that comments, labels or
pushes can now run without a person deciding. It's only a warning, and the
pipeline still publishes.

To keep the change, [commit the file](/scarn/how-to/commit-your-pipeline/).
