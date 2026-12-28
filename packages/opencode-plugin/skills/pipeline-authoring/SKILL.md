---
name: pipeline-authoring
description: Author Scarn steps, pipelines and project automations, and save them as drafts with scarn-save-pipeline-draft. Use when designing, drafting, editing or reviewing a Scarn pipeline, a step's agentPrompt, or an automation that starts one.
---

# Authoring Scarn pipelines

A Scarn pipeline is a set of **steps** (each an AI agent with a prompt, a
typed input and a typed result), a **pipeline** (which step runs after which,
and on what condition) and optionally a **project automation** (what starts
it). Design for the kind of work, not one example: a pipeline runs on every
item routed to it.

## References

Read the one you need before writing:

- [reference/documents.md](reference/documents.md) — the JSON documents the
  draft tool takes: step definitions, pipeline and automation documents.
- [reference/sdk.md](reference/sdk.md) — the TypeScript SDK
  (`defineStep`, `definePipeline`, `defineAutomation`, `defineConnector`) and what
  every field, condition, decision, lane and grant means. Read it for the
  concepts even when writing JSON.
- [reference/agent-prompts.md](reference/agent-prompts.md) — how to write a
  step's `agentPrompt`. Most of a pipeline's quality lives there.

## Side effects

Put a `decision` before every step with side effects, so nothing changes
outside the run until a person says so. A step has side effects when it has a
grant other than `read` (comment, label, update, create…) or a `readWrite`
repo, which is what a step without `repo` gets. Every path from `start` to such
a step must go through one of the decision's routes; its `catch` doesn't count.
Validation warns `PIPELINE_UNGATED_SIDE_EFFECT` for each step that breaks
this: fix every one. Never let a run make a change outside Scarn that can't be
undone (send, charge, delete, deploy, merge) without a decision first. Add no
other `decision` nodes unless the user asks for one: each read-only step
reports what it could not do, and the next one works from that.

## Routes

Label every route. Mark each threshold over an agent's judgement (a
confidence, quality or severity score) `overridable: true`, usually on the
whole `next`, so a person who disagrees can overrule it after the fact without
stopping every run. Never mark a policy gate (an approval, "tests must
pass").

## Other rules

**Read-only by default.** Give every step a read-only repo unless it must keep
changes to the repository.

**Reuse before you add.** Prefer an existing step or pipeline over a new one
that does the same job, and say which ones you reused.

**Never fabricate** a URL, credential, field name, tool name or file path. If
you need one and cannot find it, ask, or write the step's prompt so its agent
asks at run time.

## Asking

There is no question tool. When you need a choice, suggest two to four
options in plain text in your message and let the person reply in their own
words. Ask only what you cannot read from the repository; otherwise make
a sensible choice and say in one line what you assumed.

## Saving drafts with `scarn-save-pipeline-draft`

Available when the run holds the `pipelineDraft:create` grant. It saves a
bundle — `steps` (`[]` for none), an optional `pipeline` and an optional
`automation` — as **drafts** of this chat's builder session. Drafts never run:
a person reviews them in the builder and saves them there.

1. Give every item a `base`: `null` to create its key, or the key's active
   version number to edit that version. Read it from the project's catalog.
2. Send the whole bundle every time. Each call replaces the session's latest
   draft, so after the person asks for a change, save everything again.
3. Read the response. It lists each item's draft version and the validators'
   warnings. Fix every `PIPELINE_UNGATED_SIDE_EFFECT` and save again, unless
   the person has asked in this chat for the pipeline to act without asking;
   then say so.
4. On a refusal nothing was saved. Fix the issues it lists (JSON pointers into
   the document) and retry. A key that already exists with different content
   (`BUILDER_BUNDLE_*_EXISTS`): rename yours, or edit the existing one with
   its active version as `base`. `BUILDER_BUNDLE_BASE_STALE` (someone changed
   it since): re-read it and build on its new active version.
5. After saving, tell the person in a few lines what the pipeline does step by
   step and where a person comes in. Do not paste the documents back.
