# Pipeline documents (JSON)

What `scarn-save-pipeline-draft` takes. The SDK in `sdk.md` compiles to these
same documents; the concepts (steps, routes, conditions, decisions, lanes,
grants, repo modes) are explained there. This file is the JSON spelling.

## Step definition

One entry of `steps`. Only agent steps (`kind: "user_defined"`).

```json
{
  "base": null,
  "key": "reproduce-bug",
  "name": "Investigate & reproduce",
  "description": "Reproduces the reported bug in the running app.",
  "prompt": "Reproduce the bug reported on this work item...",
  "version": 1,
  "kind": "user_defined",
  "inputSchemaJson": { "type": "object" },
  "resultSchemaJson": {
    "type": "object",
    "properties": {
      "reproduced": { "type": "boolean" },
      "summary": { "type": "string" }
    },
    "required": ["reproduced", "summary"],
    "additionalProperties": false
  },
  "errors": [],
  "retry": [],
  "grants": [],
  "maxTurns": null,
  "grantRequests": false,
  "status": "active",
  "repo": { "mode": "readOnly" }
}
```

- `prompt` is the step's `agentPrompt` (see `agent-prompts.md`). It may use
  `{{input.x}}` tokens for fields `inputSchemaJson` declares.
- `inputSchemaJson` / `resultSchemaJson` are JSON Schema objects. Keep input
  fields optional unless every caller passes them. `resultSchemaJson: null`
  makes a conversation step with no structured result.
- `errors`: failure names a pipeline can `retry` or `catch`. `retry` entries:
  `{ "on": ["NoAccess"], "maxAttempts": 2 }`.
- `grants`, each `{ resource, action, scope }`:
  - `workItem` `read` on `self` | `children` | `project`.
  - `workItem` `comment`, `block`, `close`, `update` on `self` | `children`.
  - `workItem` `label` on `self` | `children` with `labels: [...]`.
  - `workItem` `create` on `children` | `project` with `labels: [...]`
    (`project` may add `keyPrefix`).
  - A step started with no work item (a schedule) may only hold `project`
    grants.
- `repo`: `{ "mode": "readOnly" }` clones and changes nothing. `{ "mode":
  "readWrite" }` (also what an omitted `repo` means) commits and pushes; it
  may add `message`, `onPushFailure: "warn"`, `baseBranch`. Give every step
  `readOnly` unless it must keep repository changes.
- `version` is ignored on save; send `1`. `status` is always `"active"`.

## Pipeline document

`pipeline: { "base": null, "document": { ... } }`.

```json
{
  "schemaVersion": 1,
  "key": "bug-repro",
  "title": "Reproduce incoming bugs",
  "start": { "to": "reproduce" },
  "nodes": {
    "reproduce": {
      "kind": "step",
      "title": "Investigate & reproduce",
      "step": "reproduce-bug",
      "next": {
        "overridable": true,
        "routes": [
          {
            "when": { "path": "result.reproduced", "op": "equal", "value": true },
            "to": "review",
            "label": "Reproduced",
            "args": { "reproduction": "result" }
          }
        ],
        "otherwise": { "to": "notReproduced", "label": "Couldn't" }
      }
    },
    "review": {
      "kind": "wait",
      "title": "Post the fix proposal?",
      "for": "decision",
      "actions": [
        { "key": "post", "label": "Post it" },
        { "key": "skip", "label": "Skip" }
      ],
      "next": {
        "routes": [
          {
            "when": { "path": "result.action", "op": "equal", "value": "post" },
            "to": "fix",
            "label": "Post it",
            "args": { "reproduction": "nodes.reproduce.result" }
          }
        ],
        "otherwise": { "to": "skipped", "label": "Skip" }
      }
    },
    "fix": {
      "kind": "step",
      "step": "propose-bug-fix",
      "next": { "routes": [{ "to": "done" }] }
    },
    "notReproduced": { "kind": "succeed", "title": "Couldn't reproduce" },
    "skipped": { "kind": "succeed", "title": "Not posted" },
    "done": { "kind": "succeed", "title": "Evidence on the issue" }
  }
}
```

- Node ids: letters, digits, `_`, `-`. Kinds: `step` (`step` is a step key),
  `wait` (`for: "decision"` with `actions`, or `"reply"`), `succeed`, `fail`
  (`error`, optional `cause`). A node with no `next` ends its path.
- `next`: `{ match?, routes, otherwise?, overridable? }`. `routes` has at
  least one entry; each is `{ when?, to, args?, label?, overridable?, each?,
  partial? }`. `match: "all"` takes every matching route, each as a lane.
- Conditions: `{ path, op, value }` or `{ path, op, ref }`; `op` is `equal`,
  `notEqual`, `lessThan`, `lessThanInclusive`, `greaterThan`,
  `greaterThanInclusive`, `contains`, `startsWith`, `endsWith`, `matches`,
  `before`, `after`; `exists` and `isEmpty` take no value; `some` / `every` /
  `none` take `where`. Combine with `{ all: [...] }`, `{ any: [...] }`,
  `{ not: {...} }`. Aggregates `sum` / `avg` / `min` / `max` / `count` take a
  list of paths in place of `path`.
- References (in `path`, `ref` and `args` strings): `result.x`, `input.x`,
  `nodes.<id>.result.x`, `nodes.<id>.input.x`, `run.input.x`, `error.x` (in a
  `catch`), `item` (inside an `each` lane). A literal arg is
  `{ "value": ... }`; a list is `{ "list": [ref-or-literal, ...] }`.
- Step nodes may add `retry: [{ on, maxAttempts }]`, `catch: [{ on, to,
  args? }]`, `maxRuns`, `timeoutSeconds`. `Scarn.MaxRunsExceeded` is caught
  like any declared error.
- `each: { over: "result.files", maxConcurrency? }` starts one lane per item;
  `partial: true` ends a lane by contributing its args to the merge at `to`.
- `inputSchema` / `outputSchema` (JSON Schema) are optional: what a run
  starts with (`run.input.*`) and hands back (args into `succeed`).

## Project automation document

`automation: { "base": null, "document": { ... } }`. What starts the
pipeline. Optional; leave it out when the user starts runs by hand.

```json
{
  "kind": "automation",
  "schemaVersion": 1,
  "key": "start-on-bugs",
  "title": "Start on bug",
  "scope": "project",
  "rules": [
    {
      "key": "new-bug",
      "event": "workItem.created",
      "next": {
        "routes": [
          {
            "when": { "path": "event.workItem.labels", "op": "contains", "value": "bug" },
            "kind": "pipeline",
            "to": "bug-repro",
            "on": "workItem"
          }
        ]
      }
    }
  ]
}
```

- `scope` is `"project"`; work-item automations are refused on save.
- Events: `workItem.created`, `workItem.ready`, `workItem.label.added`,
  `schedule` (with `cron`, optional `timezone`),
  `integrations.slack.mention`.
- Targets: `{ kind: "pipeline", to, args?, on }`, `{ kind: "step", to,
  args?, on }`, `{ kind: "skip" }`. `on: "workItem"` is required on work-item
  events and absent on `schedule` and `integrations.slack.mention`.
- Rule keys are unique within the automation.
