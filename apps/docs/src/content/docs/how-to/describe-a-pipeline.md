---
title: Describe a pipeline
description: Say what should happen in the dashboard, let your AI draft the pipeline on your machine, refine it, and save it
---

You can build a pipeline in the dashboard by describing it. Your AI drafts
the steps, the pipeline and the [automation](/scarn/guides/automations/)
that starts it; you watch the draft appear as a graph, ask for changes, and
save it.

## Before you start

The draft is written by your AI on your machine, the same way your steps
run. You need a [worker](/scarn/guides/workers/) running for the project
(`scarn init` starts one) with your AI connected
([Quickstart](/scarn/getting-started/quickstart/#connect-your-ai-tool)).
The dashboard's send button tells you when no machine is connected.

## Describe it

1. In your project, open **Pipelines & Automations** and select
   **New with AI**.
2. Say what should happen, in your own words. For example:
   - _When a PR touches checkout, run the checkout flow in Safari and attach
     a trace._
   - _Every morning, reproduce yesterday's bug reports that have enough
     detail._
   - _When a customer emails support about a crash, find the matching
     Sentry error._
3. Your AI reads your repository and the pipelines your project already
   has, then saves a draft. It appears as a graph next to the chat, with a
   few lines on what each step does and where a person comes in.

If a pipeline you already have does the job, the draft reuses it and only
adds what starts it.

## Ask for changes

Reply in the chat: _"also label the issue"_, _"only on weekdays"_, _"skip
the failing test"_. Each change is a new draft; the graph redraws, and you
can open or restore an earlier draft from the chat. Nothing runs while you
refine: drafts are only drafts.

## Save it

Select **Save**. The steps, the pipeline and the automation are stored and
turned on at once. To turn it off later, disable the automation on
**Pipelines & Automations**.

## Why it stops and asks

Anything that can't be undone, such as a comment, a label, a new issue or a
pushed branch, waits for a person at a
[decision](/scarn/guides/pipelines/#decisions). The decision lands in the
Inbox of whoever saved the pipeline. Your AI drafts it that way on purpose;
[Start from a starter](/scarn/how-to/start-from-a-starter/#remove-a-gate-from-the-cli)
shows how to remove a gate once you trust it.

Prefer a ready-made pipeline? [Start from a starter](/scarn/how-to/start-from-a-starter/).
