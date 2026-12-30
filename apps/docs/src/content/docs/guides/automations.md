---
title: Project Automations
description: Start the right pipeline when a work item is ready, with the default.ts project automation
---

A project automation reacts to events across a project and starts pipelines, or attaches work-item automations, in response. The one every project starts with is `default`, in `.scarn/pipeline-builder/default.ts`: it picks which pipeline runs when a work item becomes ready.

## `default.ts`

`scarn pipelines design` writes one wired to the pipeline it builds; `scarn pipelines init` scaffolds one that sends every ready item to the default bug pipeline (see [which to use](/scarn/reference/cli/#scarn-pipelines-init)).

```typescript
import { contains, equal } from "@scarn/sdk/pipelines";
import { defineAutomation, onEvent, skip } from "@scarn/sdk/automations";
import bugTriage from "./bug-triage";
import regressionReview from "./regression-review";

export default defineAutomation({
  key: "default",
  title: "Default",
  scope: "project",
  rules: [
    onEvent({
      key: "route-ready",
      event: "workItem.ready",
      routes: [
        {
          when: (r) => equal(r.workItem.fields.status, "manual support"),
          to: skip,
        },
        {
          when: (r) => contains(r.workItem.labels, "regression"),
          to: (r) =>
            regressionReview({ ticket: r.workItem.platformKey }).on(r.workItem),
        },
      ],
      otherwise: (r) =>
        bugTriage({
          ticket: r.workItem.platformKey,
          title: r.workItem.title,
        }).on(r.workItem),
    }),
  ],
});
```

Import each pipeline from its own file and route to the value its `definePipeline()` returns, called with the args its [input](/scarn/guides/pipelines/#input) declares. `scarn pipelines build` compiles `default.ts` to `default.automation.json` (automations are built to `<key>.automation.json`, so a pipeline and an automation can share a key).

## Events

| Event                  | Fires when                                                                                                      | `r` holds               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `workItem.ready`       | An item is open, top level and has nothing open blocking it: it arrives, its last blocker closes, or it reopens | `r.workItem`            |
| `workItem.created`     | An item is first seen, ready or not                                                                             | `r.workItem`            |
| `workItem.label.added` | A label is added to an item                                                                                     | `r.workItem`, `r.label` |
| `schedule`             | The rule's cron comes due (see [Schedules](#schedules))                                                         | `r.schedule`            |
| `integrations.slack.mention` | Someone writes `@scarn` in a Slack channel the bot is in (see [Slack mentions](#slack-mentions)) | `r.event.slack`, `r.event.payload` |
| `integrations.github.*` | Supported [GitHub App deliveries](#github-events), with no work item | `r.event.github`, `r.event.payload` |

Closed items are never ready, so a `workItem.ready` rule needs no route to skip them. An item that is already in the project when you publish does not fire `workItem.ready` again; queue a run for it explicitly (see [Run on a work item](/scarn/how-to/run-on-a-work-item/)).

## Rules and routes

Every rule has a `key`, unique within its automation: letters, digits, `_` and `-`, not starting with `_` or `-`.

`onEvent({ key, event, to })` always starts `to`. `onEvent({ key, event, routes, otherwise })` checks `routes` top to bottom: the first whose `when` matches wins, and `otherwise` applies when none does. With `match: "all"`, every matching route runs; GitHub and Slack integration rules support only `"first"`.

| Target                   | Does                                                                    |
| ------------------------ | ----------------------------------------------------------------------- |
| `p(args).on(r.workItem)` | Starts the published pipeline `p` with `args` as its input, on the item |
| `attach(x)`              | Attaches the work-item automation `x` to the item                       |
| `skip`                   | Does nothing                                                            |

A pipeline call's args are typed against the pipeline's `input`, and publishing checks them against its `inputSchema`. Bind work-item data into them: `r.workItem.platformKey` (the item's key, such as `ABC-123`), `r.workItem.id`, `r.workItem.title` and the other fields below. A bare `p` works only when its input has no required keys. `.on(r.workItem)` (or `.on(r.child)` on `child.*` events) ties the run to the item; the compiled rule always names one on a work-item event, and the SDK defaults it to `r.workItem` when you leave it out. See [Calling a pipeline from a rule](/scarn/guides/pipelines/#calling-a-pipeline-from-a-rule).

`when` uses the same conditions as pipeline [transitions](/scarn/guides/pipelines/#transitions) (`equal`, `contains`, `exists`, …) on `r.workItem.title`, `description`, `labels`, `state`, `fields.<name>`, `platformKey` and `id`.

## Schedules

A `schedule` rule in a project automation starts a step or a pipeline on a cron. The usual job is polling an external system: the step imports each new or changed item it finds as a work item (see [Importing work items](#importing-work-items)), and your `workItem.created` and `workItem.ready` rules take it from there. A pipeline target suits recurring work that isn't about one item, such as a nightly triage (see [Starting a pipeline](#starting-a-pipeline)).

```typescript
import { defineAutomation, onEvent } from "@scarn/sdk/automations";
import { pollAcme } from "./steps";

export default defineAutomation({
  key: "acme-intake",
  title: "Acme intake",
  scope: "project",
  rules: [
    onEvent({
      key: "poll-acme",
      event: "schedule",
      cron: "*/15 * * * *",
      timezone: "Europe/Stockholm",
      to: (r) =>
        pollAcme({
          since: r.schedule.previousScheduledFor,
          until: r.schedule.scheduledFor,
        }),
    }),
  ],
});
```

| Option        | Default                  | Description                                                                                                                                                                                                                                                                                                                       |
| ------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cron`        | required                 | 5 fields (minute, hour, day of month, month, day of week), with `*`, `,`, `-`, `/` and month or day names (`JAN`, `MON`), or one of `@hourly`, `@daily`, `@midnight`, `@weekly`, `@monthly`, `@yearly`, `@annually`. No seconds field and no `?`, `L`, `W` or `#`                                                                 |
| `timezone`    | `"UTC"`                  | IANA name the cron is read in. A time in a skipped daylight-saving hour fires at the next valid time; one in a repeated hour fires once                                                                                                                                                                                           |
| `concurrency` | `{ max: 1, waiting: 0 }` | How many runs of this schedule may be open at once: `max` running and `waiting` more queued behind them. For a pipeline target it counts whole runs. Can also name one `per: "project"` [shared group](/scarn/guides/steps/#sharing-a-limit-between-steps), alone or in an array with the limit: `[{ max: 1, waiting: 0 }, jira]` |

`defineAutomation` and publishing both check the cron and timezone. The rule's `key` names the schedule: the summary, `scarn automations run` and the run history all use it.

A schedule rule is about no work item, so it targets a step or a pipeline, without `.on(...)`, or `skip`. `attach(...)` needs a work item. A step target may only have `project` grants (see [Importing work items](#importing-work-items)); publishing rejects a step with grants on `self` or `children`. With `match: "all"`, at most one route may match per run.

### Starting a pipeline

A schedule rule can start a pipeline. The run has [no work item](/scarn/guides/pipelines/#runs-without-a-work-item); give it what it needs through its input, from `r.schedule` and literals:

```typescript
onEvent({
  key: "nightly-triage",
  event: "schedule",
  cron: "0 2 * * *",
  concurrency: { max: 1, waiting: 1 },
  to: (r) => triage({ ticket: "NIGHTLY", summary: r.schedule.key }),
}),
```

- **Whole runs are limited.** When the cron comes due, the run starts if fewer than `max` of the schedule's runs are open. Otherwise it is held, and shows as `queued`, if fewer than `waiting` are held. Otherwise the time is skipped. When one of the schedule's runs ends, its oldest held run starts.
- **Grants.** The run's steps get only their `project` grants. Publishing doesn't fail for a step with `self` or `children` grants, but it warns, and `scarn pipelines push` prints the warning: `pipeline "triage" step "fix" has self grants, which a scheduled run (no work item) won't get`.
- **Questions** the run asks wait on the run page and in the inbox, not as work item comments.

A project's enabled automations can have at most 20 schedules together. Publishing or enabling an automation that would go over fails.

### What `r.schedule` holds

| Ref                               | Value                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `r.schedule.key`                  | The rule key                                                                                                               |
| `r.schedule.scheduledFor`         | The cron time this run is for, as an ISO date-time. Not the moment the run started; for Run now, the moment you pressed it |
| `r.schedule.previousScheduledFor` | `scheduledFor` of the schedule's most recent **succeeded** run, or `null` before the first one                             |
| `r.schedule.timezone`             | The timezone the cron is read in                                                                                           |

Use them in `when` and in the step's args, as in the example above. `previousScheduledFor` only moves forward when a run succeeds, so a failed or skipped run widens the next run's window rather than losing items. When it is `null`, the step decides how far back to look.

### How a schedule fires

Scarn checks schedules once a minute. A schedule whose time has come starts its pipeline run, owned by the schedule, or its step as a **scheduled Task**: a Task with no work item, owned by the schedule. It has no activity lines, no blockers and no summary comment, and a worker picks it up like any other Task.

- **Missed times collapse.** If several cron times passed since the last check, the schedule runs once, for the latest one. Nothing is backfilled.
- **A full schedule is skipped.** With the default concurrency, a run that comes due while the previous one is still open starts nothing and is recorded as a skip, not an error. The step's project-wide [concurrency limits](/scarn/guides/steps/#limiting-concurrency) apply too, and a run is skipped when any of its groups is full; the step's per-work-item limits don't apply, since a scheduled Task has no work item.
- **Errors wait for the next cron time.** If the run can't start, for example because the step no longer exists or its args don't fit, the error is recorded on the schedule and it tries again at its next cron time, not every minute.
- **Enabling and publishing don't fire.** The first run is at the next cron time after you enable or publish. Disabling an automation stops new runs; open Tasks keep running until they end or you cancel them.

Publishing keeps a schedule by its rule key. Changing its cron or timezone recomputes the next run. Removing the rule removes the schedule; its Tasks stay in the history. Adding the same key back later starts a new schedule, whose first `previousScheduledFor` is `null`.

### Run now

Run a schedule once, immediately, to test it: select **Run now** next to the schedule on the _Pipelines & Automations_ page, or run:

```bash
scarn automations run acme-intake poll-acme
```

It goes through the same concurrency check as a scheduled run, with `scheduledFor` set to now, and needs `executions:write`. It works while the automation is disabled and doesn't move the next run. If a run of the schedule is still open, nothing starts and it isn't counted as a skip. A Run now that succeeds moves `previousScheduledFor` forward like any other run.

The usual order is: push, Run now until the step does what you want, then `scarn automations enable`.

### Importing work items

An import is a [code step](/scarn/guides/steps/#code-steps) that reads an external source and writes what it finds through [`context.workItems`](/scarn/guides/steps/#writing-work-items-from-a-code-step). It needs these grants on `project`:

| Feature                                                                | Allows                                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `Features.workItems.read({ scope: "project" })`                        | `latestSourceUpdate`, the import's cursor                                     |
| `Features.workItems.create({ scope: "project", labels, keyPrefix? })`  | `upsert` of a key the project doesn't have yet, and `create`                  |
| `Features.workItems.update({ scope: "project", keyPrefix?, labels? })` | `upsert` of a key the project already has, including closing and reopening it |

`keyPrefix` limits a grant to keys that start with it, so a mistake in your mapper can't touch another source's items. `labels` limits the labels a write may set.

```typescript
import { defineCodeStep, Features, z } from "@scarn/sdk/steps";
import { listAcmeTickets } from "./acme"; // your client for the source

const ACME = { platform: "custom", keyPrefix: "acme:" } as const;
const grant = {
  scope: "project",
  keyPrefix: "acme:",
  labels: ["acme"],
} as const;

export const importAcme = defineCodeStep({
  key: "import-acme",
  name: "Import Acme tickets",
  status: "active",
  features: [
    Features.workItems.read({ scope: "project" }),
    Features.workItems.create(grant),
    Features.workItems.update(grant),
  ],
  resultSchema: z.object({ upserted: z.number() }),
  fn: async (_input, { workItems }) => {
    const latest = await workItems.latestSourceUpdate(ACME);
    const since = latest ? new Date(Date.parse(latest) - 5 * 60_000) : null;
    let upserted = 0;
    // Oldest-updated first, one page (≤ 100 tickets) at a time.
    for await (const page of listAcmeTickets({ updatedSince: since })) {
      const saved = await workItems.upsert(
        page.map((ticket) => ({
          platform: ACME.platform,
          platformKey: `${ACME.keyPrefix}${ticket.id}`,
          title: ticket.title,
          description: ticket.body,
          state: ticket.closed ? ("closed" as const) : ("open" as const),
          sourceUpdatedAt: ticket.updatedAt,
          labels: ["acme"],
        })),
      );
      upserted += saved.length;
    }
    return { upserted };
  },
});
```

- **`upsert` writes by `(platform, platformKey)`.** A new key is created and fires `workItem.created` (and `workItem.ready`) once; an existing key is updated. An item overwrites the stored one only when its `sourceUpdatedAt` is newer, so re-reading the same tickets is harmless.
- **`latestSourceUpdate({ platform, keyPrefix })` is the cursor.** It returns the newest `sourceUpdatedAt` among the project's items under that prefix, or `null` before the first import. Scarn stores no other state for the import.
- **Read the source in ascending order.** Ask the source for items oldest-updated first and `upsert` page by page. Every saved page is then older than every unsaved one, so if a run fails halfway, the next run resumes from the cursor without skipping anything. Subtract a few minutes of overlap from the cursor to cover equal timestamps and sources that filter by the minute.
- **Platforms.** `platform` is `custom`, `jira` or `github`. Jira and GitHub items keep their platform, so comments and links work as for synced items.

Jira and GitHub have ready-made import steps; see [Import Jira or GitHub issues on a schedule](/scarn/how-to/integrations/#import-on-a-schedule). For a step-by-step version of the example above, see [Import from any tracker](/scarn/how-to/import-from-any-tracker/).

:::note[A worker can do only what its user can]
A scheduled Task runs as the user whose worker claimed it, and every `context.workItems` call is checked against that user's project role as well as the step's grants: `work-items:write` for `upsert` and `create`, `work-items:read` for `latestSourceUpdate`. Grants only narrow what the user may do; they never add to it. If the user lacks the permission, or loses it, the next call fails with `WorkItemsRefusedError` and the schedule shows the error.
:::

An agent step can create items too, with `Features.workItems.create({ scope: "project", labels })` and the `scarn-create-work-item` tool. Its items live on platform `custom`, a key the project already has returns that item unchanged, and a Task creates at most 100 this way. `update` on `project` is for code steps only.

### Following a schedule

On the _Pipelines & Automations_ page, each schedule shows its cron and timezone, the next run, when it last fired, its last Task's status, the number of failures in a row (cancelled Tasks don't count or break the streak), its last skip and its last error. While the automation is disabled there is no next run. **History** opens the schedule's Tasks on the _Runs_ page, whose **Scheduled** filter lists the runs of every schedule.

From a terminal, [`scarn automations list`](/scarn/reference/cli/#scarn-automations-list) prints the same summary.

## GitHub events

A project automation can react to `integrations.github.issues`,
`integrations.github.issue_comment`, `integrations.github.pull_request`,
`integrations.github.workflow_run`, `integrations.github.check_suite` and
`integrations.github.check_run`.
These are GitHub's event names, not synthetic triggers such as `ci.failed`;
filter actions and payload fields with `when`.

The [`githubApp` connector](/scarn/how-to/integrations/#github-in-steps-github-app-or-github-mcp)
names the same events: `githubApp.events.issues` is the string
`"integrations.github.issues"`, typed as that literal. Use whichever reads
better; both store the same automation.

```typescript
import { githubApp } from "@scarn/sdk/connectors";

onEvent({ key: "opened", event: githubApp.events.issues, routes: [/* … */] });
// the same rule as
onEvent({ key: "opened", event: "integrations.github.issues", routes: [/* … */] });
```

[Call GitHub as the App](/scarn/guides/steps/#call-github-as-the-app) has a
full automation that answers new issues.

Start with [CI and PR examples](/scarn/how-to/github-events/), or the
[`onWorkflowFailed` helper](/scarn/reference/sdk/#onworkflowfailedoptions).

### Run CI on a push

GitHub asks for a commit's checks with `check_suite`: action `requested` on a
push, `rerequested` when someone re-runs all checks. This rule starts your own
`ci` pipeline for both:

```typescript
import { all, any, equal, onEvent, skip } from "@scarn/sdk/automations";
import { githubApp } from "@scarn/sdk/connectors";
import { exists } from "@scarn/sdk/pipelines";

onEvent({
  key: "check-suite",
  event: githubApp.events.check_suite,
  concurrency: { max: 3, waiting: 100 },
  routes: [{
    when: (r) => all(
      any(
        equal(r.event.payload.action, "requested"),
        equal(r.event.payload.action, "rerequested"),
      ),
      exists(r.event.payload.check_suite.head_branch),
    ),
    to: (r) => ci({
      owner: r.event.payload.repository.owner.login,
      repo: r.event.payload.repository.name,
      sha: r.event.payload.check_suite.head_sha,
      branch: r.event.payload.check_suite.head_branch,
    }),
  }],
  otherwise: skip,
});
```

A `null` `head_branch` marks a push to a fork, so `exists` skips those.
The `scarn/github-ci` Library entry has this rule and the pipeline that runs
your commands and reports the check: see
[Run CI on your workers](/scarn/how-to/run-ci-on-your-workers/).

### Event context

| Ref | Value |
| --- | --- |
| `r.event.github.event` | GitHub's `X-GitHub-Event`, such as `workflow_run` |
| `r.event.github.action` | Payload action, or `null` when absent |
| `r.event.github.deliveryId` | `X-GitHub-Delivery` identifier |
| `r.event.github.repo` | Matched repository `{ id, fullName }` |
| `r.event.payload` | Verified, raw GitHub payload, typed per event |

The target is a step, pipeline, or `skip`, without `.on(...)` or `attach`.
The run has no work item and acts as the automation with **project grants
only**, never as the GitHub sender. A step can create a work item explicitly
when the event merits tracking.

Every matching GitHub **rule** fires, in every project whose GitHub App
integration covers the repo. Within each rule, only the **first matching
route** runs (`match: "all"` is not supported); unmatched routes fall through
to `otherwise`, or skip.

### Concurrency and conversations

Each rule defaults to `concurrency: { max: 3, waiting: 20 }`. Set an inline
limit, a `per: "project"` named concurrency group handle, or an array with
one of each, as for schedules. A group shares capacity with other rules and
steps; a group alone keeps the rule's default limit too. When the waiting
limit is full, the dispatch is recorded as skipped with a reason, not
silently discarded.

Set `conversation` to a string, a string ref, or a callback returning
`concat(...)` from `@scarn/sdk/automations`, for example
`concat("gh:branch:", r.event.payload.workflow_run.head_branch)`. For a standalone
step, this keys its conversation directly. For a pipeline, the resolved key is
run metadata, **not an injected input argument**: step nodes inherit it unless
they declare their own [conversation setting](/scarn/guides/pipelines/#conversation-keys),
which takes precedence. Repeated deliveries with the same project-scoped key
continue the conversation; each step resumes its own saved session, and turns
in that conversation are serialized. Without a rule key or a step-level key,
each visit gets a fresh conversation.

### Public repositories and self-triggering

Anyone can open an issue on a public repo. Treat issue text and PR content
as untrusted input. A signature authenticates delivery from GitHub, **not**
the sender's permission to launch privileged work. For trusted issue intake:

```typescript
import { all, any, equal, onEvent } from "@scarn/sdk/automations";

onEvent({
  key: "trusted-issues",
  event: "integrations.github.issues",
  routes: [{
    when: (r) => all(
      equal(r.event.github.action, "opened"),
      any(
        equal(r.event.payload.issue.author_association, "OWNER"),
        equal(r.event.payload.issue.author_association, "MEMBER"),
        equal(r.event.payload.issue.author_association, "COLLABORATOR"),
      ),
    ),
    to: (r) => triageIssue({ issue: r.event.payload.issue }),
  }],
});
```

Import your own `triageIssue` pipeline. This filters the raw-event rule only;
it does **not** restrict the existing issue mirror or `workItem.created`
rules. Pick one intake path for the same work to avoid duplicate runs.

There is **no built-in self-trigger guard**. Scarn-created `scarn/*` branches
and bot activity can trigger another run. The [CI example](/scarn/how-to/github-events/#triage-failed-ci)
uses supported `not(startsWith(...))` and `not(endsWith(...))` predicates to
exclude both Scarn branches and `[bot]` senders. Apply equivalent filters
for the event and branch policy you use.

### Delivery diagnostics and limits

Open **Project → Settings → Deliveries**, also linked from the integration
card. It shows dispatch outcomes:
`started`, `held`, `skipped` or `failed`, their reasons, and links to the
Task or run when one exists. A held run is waiting for concurrency capacity;
a failed dispatch is not the same thing as a pipeline that started and later
failed.

| Limit / behavior | Result |
| --- | --- |
| Delivery body over 1 MiB | HTTP `413`; not stored |
| Resolved target args over 256 KiB | Dispatch fails with `ARGS_TOO_LARGE`; pass selected fields rather than the whole payload |
| Duplicate `X-GitHub-Delivery` | Deduplicated per source; replaying the same delivery does not start another run |
| No matching project | Event recorded as processed with `no_matching_project`, no dispatches |
| Unsupported event (including `push`) | Acknowledged and ignored |
| Retention | Inbound events are pruned after 30 days |

Publishing without a `github_app` integration **warns, not fails**; rules wait
until the project connects GitHub. Token integrations do not count. Check the
repo scope, enabled automation, rule filters and granted events when nothing
starts. Missing App permissions require an installation owner's approval;
self-hosted App owners must first update the
[permissions and subscriptions](/scarn/self-hosting/github-app/#permissions).
No GitHub comment or check reply is posted automatically. To reply, have a
step call the [`githubApp` connector](/scarn/guides/steps/#call-github-as-the-app).
The [`scarn/github-ci` entry](/scarn/how-to/run-ci-on-your-workers/) reports
its check this way.

## Slack mentions

A project automation can react to `integrations.slack.mention`: someone writes
`@scarn <request>` in a Slack channel the bot is in, in a workspace the
project's [Slack integration](/scarn/how-to/slack/) links. It works like a
[GitHub event](#github-events): Scarn posts nothing in Slack itself, and the
pipeline acks and replies through its own steps. See
[Ask @scarn in Slack](/scarn/how-to/slack/) for a complete example.

```typescript
import { concat, equal, onEvent, type EventContext } from "@scarn/sdk/automations";

const thread = (r: EventContext<"integrations.slack.mention">) =>
  concat("slack:", r.event.slack.channelId, ":", r.event.slack.threadTs);

onEvent({
  key: "answer-mentions",
  event: "integrations.slack.mention",
  conversation: thread,
  concurrency: { max: 1, waiting: 10, key: thread },
  routes: [{
    when: (r) => equal(r.event.slack.channelId, "C0123456789"),
    to: (r) =>
      slackRequest({
        request: r.event.slack.text,
        channelId: r.event.slack.channelId,
        ts: r.event.slack.ts,
        threadTs: r.event.slack.threadTs,
      }),
  }],
});
```

### Event context

| Ref | Value |
| --- | --- |
| `r.event.slack.teamId` | The workspace's Slack id |
| `r.event.slack.eventId` | Slack's event id |
| `r.event.slack.channelId` | The channel's Slack id |
| `r.event.slack.userId` | The Slack user id of whoever mentioned @scarn |
| `r.event.slack.ts` | The message's Slack timestamp |
| `r.event.slack.threadTs` | The thread's root timestamp: the message's own `ts` for a top-level mention |
| `r.event.slack.text` | The message with the `@scarn` mention removed, or `""` when nothing follows it |
| `r.event.payload` | Verified, raw Slack event |

User and channel names aren't resolved; a step that needs them looks them up
through the [Slack connection](/scarn/connections/slack/). The target is a
step, pipeline, or `skip`, without `.on(...)` or `attach`. The run has no work
item, and its steps get only their `project` grants, as for GitHub events.

Every matching rule fires, in every enabled automation of every project linked
to the workspace. Within each rule, only the **first matching route** runs.

### Choosing channels

A rule picks its channels with `when`, by channel ID, never by name:
`equal(r.event.slack.channelId, "C0123456789")`. A rule without a channel
filter answers in **every channel the bot is in**, including channels used by
other projects linked to the same workspace. Publishing or enabling warns with
`AUTOMATION_SLACK_RULE_NO_CHANNEL_FILTER` for each route, and `otherwise`,
whose `when` never references `event.slack.channelId`; routes to `skip` are
exempt. It's a warning, so a rule meant to answer everywhere still publishes.
An empty mention fires with `text: ""`; filter it with `when` if you need to.

### One run per thread

Mention rules take `concurrency` and `conversation` as
[GitHub rules](#concurrency-and-conversations) do, with the same default,
`{ max: 3, waiting: 20 }`. Key both by the thread, as in the example:

- **`conversation`** makes a later mention in the thread resume each step's
  session, so the agent sees the thread's earlier turns.
- **`concurrency.key`** splits the limit per resolved key, so
  `{ max: 1, waiting: 10, key: thread }` runs one mention per thread at a
  time, holds up to 10 behind it, and starts them in order. Threads don't
  block each other. A mention past `waiting` is recorded as
  `skipped: concurrency_full`.

### Nothing is posted automatically

Scarn doesn't ack, reply, or report a queued, busy, failed or cancelled run in
Slack, and posts no ephemeral messages. **A failed or cancelled run is
silent** unless the pipeline handles it. To ack and answer, add steps that post
through the project's [Slack connection](/scarn/connections/slack/): see
[Ack and reply](/scarn/how-to/slack/#ack-and-reply).

A mention that starts nothing is recorded in **Project → Settings →
Deliveries**, as for [GitHub deliveries](#delivery-diagnostics-and-limits):
`no_matching_project` when no project links the workspace, `no_rule` when no
rule matches, and `skipped: concurrency_full` when the thread is full.

## Push and enable

`scarn pipelines push` publishes every built automation document after the pipelines. A new automation starts **disabled**, so nothing runs until you turn it on:

```bash
scarn automations enable default
```

Turn it off again with `scarn automations disable default`. See [`scarn automations`](/scarn/reference/cli/#scarn-automations).
