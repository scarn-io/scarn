# @scarn/local-dev

A private, seedable test project on your local stack. One command (`seed`)
puts the `acme-sandbox` project into a known state: one pipeline per engine
mechanic, plus work items that drive each branch. Then you run the real worker
against it the way a user would.

Unlike the public demo (`packages/core/src/demo-project/`), nothing here is
replayed history. Steps are really pushed, pipelines really published, and
runs really executed by the `scarn` worker.

## Prerequisites

```sh
docker compose up -d && bun run db:push   # once
ENABLE_DEV_LOGIN=true bun run dev         # leave running
```

- **Docker.** Steps run in the managed `bun1` container, except `ld-grill`,
  which runs on `Runtime.host()`.
- **An AI provider configured for OpenCode.** Most steps are AI steps. Only
  `ld-loop`, `ld-errors`, `ld-merges` and `ld-codestep-with-mcp` run without an agent;
  `ld-bundles` needs one for `build-prototype`;
  `ld-grill` also uses the `/grilling` skill.

## Commands

```sh
bun run --filter @scarn/local-dev seed      # every time you want a clean slate; queues nothing
bun run --filter @scarn/local-dev seed -- --queue-all   # also queue a run for every item
bun run --filter @scarn/local-dev work      # add the sandbox to the background worker
bun run --filter @scarn/local-dev work -- -c 4                              # 4 tasks at once
bun run --filter @scarn/local-dev work -- --once                            # one task, then exit
bun run --filter @scarn/local-dev work -- --once --work-item-id <id>        # step one item through
bun run --filter @scarn/local-dev work -- --dry-run
bun run --filter @scarn/local-dev typecheck
bun run --filter @scarn/local-dev pull-inventory   # regenerate ld-codestep-with-mcp's typed catalog
```

Plain `work` runs `scarn work` in the sandbox checkout,
which starts the background worker if none runs and adds the project to it. It
returns once the project is added; the background worker keeps draining the
queue. Extra arguments (`-c`, `-k`, `--work-item-id`,
`--dry-run`) go to `scarn work`. Follow and control the worker with `worker`,
which forwards to `scarn worker <args>` with the same instance and server:

```sh
bun run --filter @scarn/local-dev worker status
bun run --filter @scarn/local-dev worker logs -f
bun run --filter @scarn/local-dev worker stop
```

The instance is `scarn-local-dev`, not `scarn-dev`. An instance saves the
server it works for on its first start, so sharing `scarn-dev` with a link
you also point at production would make `work` fail with a base URL mismatch.

`--once` runs `scarn worker start --foreground --once` in the sandbox checkout
instead. It polls a single time and claims one task (one pipeline step), not a
whole run, then exits once that task finishes. To take every item to its
outcome, use plain `work`.

Every command runs `apps/cli` from source with
`SCARN_WORKER_INSTANCE=scarn-local-dev` and `SCARN_BASE_URL` set to the local
server, so its worker, logs and saved settings stay apart from an installed
`scarn` worker.

## What `seed` does

`seed` always resets. There is no separate reset command.

1. **Guard.** Refuses unless `DATABASE_URL` and `BASE_URL` both point at
   localhost.
2. **Preflight.** Checks that the app is up at `BASE_URL`.
3. **Auth.** Uses your `~/.scarn/auth.jsonc` profile for `BASE_URL`. If you
   have none, it dev-logs in as `local-dev@scarn.local` and saves that
   profile. Other profiles are left alone.
4. **Project.** Finds or creates `acme-sandbox`, whose `gitUrl` is
   `~/.scarn-local-dev/acme-shop.git`.
5. **Admin and secrets.** Gives you the full admin permission set on the
   project, then saves the `LOCAL_DEV_API_KEY` project secret (created, or
   its value replaced).
6. **Reset.** Deletes the project's work items, runs, tasks and
   notifications. The project, steps and pipelines are kept; the next steps
   bring them up to date.
7. **Repo.** Rebuilds `template-mirror.git`, `acme-shop.git` and the
   `acme-shop` checkout from `github.com/scarn-io/demo-shop-template`,
   mirrors `src/local-test-project/.scarn/` (the pipeline sources) into the
   checkout, and vendors the local SDK as a tgz.
8. **Pipelines.** Runs `pipelines build`, commits and pushes to
   `acme-shop.git`, then runs `pipelines push`, which publishes the
   `local-secrets` environment and the `branch` and `inventory` concurrency
   groups before the steps and also publishes the pipelines and the
   `default`, `ld-schedule`, `ld-slack`, `ld-concurrency-sync` and
   `ld-github-import` project automations, then enables `ld-schedule` and
   `ld-slack` with `automations enable`.
   `default` is disabled unless you pass `--queue-all`.
9. **Work items.** Upserts 32 work items. Without `--queue-all` nothing is
   queued; with it, the default automation routes and queues each one as it
   becomes ready.
10. **Prints** the project URL and a table of each item's key, pipeline,
    expected outcome and id.

To run one item, queue its pipeline from the checkout and start the worker:

```sh
cd ~/.scarn-local-dev/acme-shop
SCARN_BASE_URL=http://localhost:3000 bun <repo>/apps/cli/src/index.ts \
  pipelines run <pipeline> --work-item-id <id>
bun run --filter @scarn/local-dev work
```

## Pipelines

Sources are in `src/local-test-project/.scarn/pipeline-builder/`. The shared
steps are in `steps.ts`, `ld-routes-all`'s in `routes-all-steps.ts`,
`ld-merges`'s in `merges-steps.ts`, `ld-secrets`'s in `secrets-steps.ts`,
`ld-codestep-with-mcp`'s in `mcp-steps.ts`, `ld-bundles`'s in
`bundles-steps.ts` and `ld-concurrency`'s in `concurrency-steps.ts`.
The `local-secrets` environment `ld-secrets` runs in is defined in
`secrets-environment.ts`, and the `branch` and `inventory` concurrency groups
in `concurrency-groups.ts`; push publishes both before the steps. `shop.ts`
holds what the AI steps share.
`fields.demo` (the pipeline key without `ld-`) picks the pipeline. The
route binds the pipeline's `input` from the work item's title, description
and other fields, and that input picks the branch.

Steps that reason or write (classify, triage, propose and apply a fix, plan
files, reproduce, write a test, summarise) are AI steps that read the work
item's title and description and work against the `acme-shop` checkout.
Where an AI step decides a branch, the work item's field reaches it as a hint
its prompt tells it to honor, and the seeded description agrees with it. So
`expect` is the usual outcome, not a guaranteed one. Steps that only exist to
exercise engine mechanics (`attempt`, `flaky`, `recover`, `edit-file`,
`collect-edits`, `grill-stopped` and everything in `merges-steps.ts` and
`concurrency-steps.ts`) stay code steps, so those branches are exact.

| Pipeline               | Mechanics                                                                          | Branch driven by                                                   |
| ---------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `ld-linear`            | Linear chain, `succeed`. Also the default automation's `otherwise`                 | —                                                                  |
| `ld-choice`            | Conditional `next`, `otherwise`, several terminals including `fail`                | `severity`: `critical`, `minor`, `invalid`                         |
| `ld-decision`          | `decision` wait (approve / revise / reject), revise loops back with `feedback`     | `requiresApproval`, then you pick an action                        |
| `ld-reply`             | `reply` wait, loop back with the answer, `maxRuns`                                 | `detail`: `thin` asks, `full` skips the question                   |
| `ld-loop`              | Self-loop carrying input, `maxRuns`, `catch(Scarn.MaxRunsExceeded)`                | `passOnAttempt`: `3` passes, `99` gives up                         |
| `ld-errors`            | `retry`, `timeoutSeconds` → `Scarn.Timeout`, `catch(Scarn.StepFailed)`             | `failMode`: `throw`, `sleep`, `none`                               |
| `ld-lanes-merge`       | `each` with `maxConcurrency`, `toleratedFailures`, `.partial()` merge, `decision`  | `files` (lane count), `failFiles` (lanes that throw)               |
| `ld-routes-all`        | `match: "all"`, always + conditional routes, partial and closing merges            | `category`, `affectedPages`                                        |
| `ld-merges`            | `.partial()` partial merge, closing merge, conditional and `each` lanes filtered   | `services`, `unhealthy`, `failingSuite`, `scan`, `advisories`      |
| `ld-grill`             | Agent conversation, `maxTurns`, `catch(Scarn.MaxTurnsExceeded)`                    | The work item title is the topic; you answer in the UI             |
| `ld-secrets`           | Named environment (`local-secrets`) with a `secret` var, log masking               | The `LOCAL_DEV_API_KEY` project secret seed saves                  |
| `ld-codestep-with-mcp` | Typed MCP tool step, code step calling `context.connectors`, declared error caught | `sku`: `MUG-01`, `TEE-02` (short), `SCARF-09` (unknown)            |
| `ld-bundles`           | Auto-shared bundle field, undeclared agent bundle, comment linking both            | —                                                                  |
| `ld-concurrency`       | Named, stacked and project-wide concurrency groups, `catch(ConcurrencyGroupFull)`  | `holdSeconds`, and how many items run at once                      |
| `ld-slack-request`     | No work item; rule conversation and keyed concurrency, Slack MCP ack/post steps    | Started by `ld-slack` for an `@scarn` mention; see [Slack](#slack) |

`ld-schedule.ts`, `ld-slack.ts`, `ld-concurrency-sync.ts` and
`ld-github-import.ts` are project automations rather than pipelines; see
[Schedules](#schedules), [Slack](#slack),
[Concurrency groups](#concurrency-groups) and [GitHub import](#github-import).

### Typed MCP calls

`ld-codestep-with-mcp` (`fields.demo: "codestep-with-mcp"`) calls the shop's
inventory, a dependency-free stdio MCP server in `.scarn/inventory-mcp.mjs`
that the worker starts with `bun` inside the `bun1` container. `connectors.ts` binds it to the typed catalog in
`mcp/inventory.tools.ts`, so tool names, arguments and results are
type-checked:

- `lookup-sku` is an MCP tool step (`inventory.tools.lookupSku.step()`). Its
  input is the tool's arguments, and the pipeline routes on its typed
  `found`.
- `reserve-order` is a code step with `connectors: { inventory }`. Its `fn`
  (`reserveOrderFn`) re-reads the stock with
  `connectors.inventory.lookupSku`, fails with its declared
  `Order.OutOfStock` when the order doesn't fit, and otherwise calls
  `connectors.inventory.reserveStock`. The pipeline catches
  `Order.OutOfStock` into `backordered`.

The catalog and `mcp/inventory.lock.json` are generated; don't edit them.
After changing a tool in `inventory-mcp.mjs`, run `pull-inventory`, which
lists the server's tools with the codegen `scarn mcp pull` uses. Stock resets
whenever the server restarts, so every run starts from the same numbers.

### Artifact bundles

`ld-bundles` (`fields.demo: "bundles"`) produces one bundle of each kind and
a comment that links to both:

- `write-report` is a code step. It writes an HTML bug report (page,
  stylesheet, a hash-routed script and an SVG) under `artifactsDir` and
  returns `Artifact.path("report")` for its `z.artifact.bundle({ share: true })`
  field, so the report is shared by link as soon as it has uploaded.
- `build-prototype` is an AI step. Its agent builds a static prototype in
  `out/prototype/` and submits it with `scarn-submit-artifact` and
  `name: "prototype"`, without `field`. That makes it an undeclared bundle,
  which stays private until you click **Share** on the run's artifacts.
- `post-bundle-links` drafts a work item comment with
  `Artifact.link({ step: writeReport, path: "report" })` (required) and
  `Artifact.link("prototype/")` (optional, dropped if the agent didn't submit
  it). Approve the draft from the work item to see the resolved links.

Without sharing configured, both bundles still upload and download, the
report's link points at its page in the app, and the bundle page says
sharing is off. To turn sharing on, the content origin must be a host other
than `localhost`. Add to the root `.env` (`.env.example` already has both):

```sh
SCARN_ARTIFACT_CONTENT_URL=http://artifacts.localhost:3001
ARTIFACT_SHARE_SECRET=<openssl rand -hex 32>
```

Restart `bun run dev`. It starts the standalone API on port 3001 next to
Next, and that API serves `/s/…` and `/p/…` for the content host (Next only
mounts the API under `/api`, so port 3000 can't).

Browsers resolve `*.localhost` to loopback, so the share link opens without
any DNS setup. Set this up before the item runs: auto-sharing happens when
the bundle finishes uploading, so a report uploaded while sharing was off
stays private (share it by hand, or rerun `seed` and `work`).

Routing items are seeded too: a closed item (never ready), a
`status: "resolved"` item (skipped) and one with no `demo` field (runs
`ld-linear`).

These items stop and wait for you in the UI: `decision-required`
(`review-fix`), `reply-thin` (`ask-for-details`), `lanes-clean` and
`lanes-tolerated` (`approve-edits`), and `grill`.

### Schedules

`ld-schedule.ts` holds the `ld-schedule` project automation. Its
`sweep-coupons` rule runs every 5 minutes (UTC) and starts the
`sweep-coupons` step as a scheduled Task, with no work item. The agent finds
the shop's coupon codes and creates a work item for each with its `create`
grant on `project`, keyed `coupon:<CODE>` and labelled `coupons`. The
`default` automation then routes each new item to `ld-linear`. Run it again
and it finds the same keys, so it creates nothing new.

Seed enables it, but nothing fires on its own until the minutely tick runs,
and the tick is off locally. To try it, start the worker (`work`), then
either:

- **Run now:** select **Run now** next to the schedule on the _Pipelines &
  Automations_ tab, or run
  `bun apps/cli/src/index.ts automations run ld-schedule sweep-coupons` from
  `~/.scarn-local-dev/acme-shop` with `SCARN_BASE_URL` set to the local
  server. This starts a run right away and doesn't change when the next
  scheduled run is.
- **The tick:** set `AUTOMATION_SCHEDULE_TICK_CRON_SECRET` in the root `.env`,
  restart `bun run dev`, and call the route the scheduler calls:

  ```sh
  curl -X POST -H "Authorization: Bearer $AUTOMATION_SCHEDULE_TICK_CRON_SECRET" \
    http://localhost:3000/api/internal/automations/schedules/tick
  ```

  It only fires schedules that are due, so outside a 5-minute mark it
  returns `fired: 0`. To have it fire on its own, call it every minute, as
  EventBridge does in production:

  ```sh
  while true; do
    curl -s -X POST -H "Authorization: Bearer $AUTOMATION_SCHEDULE_TICK_CRON_SECRET" \
      http://localhost:3000/api/internal/automations/schedules/tick; echo
    sleep 60
  done
  ```

  The previous run must have finished before the next one starts; a run that
  comes due while one is still open is recorded as a skip.

Follow it with **History** on the _Pipelines & Automations_ tab, the
**Scheduled** filter on _Runs_, or `automations list`.

### Concurrency groups

A concurrency group limits how many Tasks are live at once: `max` hold a
place, `waiting` more show as **Waiting for slot**, and anything beyond is
dropped. Limits belong to steps and schedule rules, so they apply however a
Task starts. Every step in `concurrency-steps.ts` is a code step that sleeps
for `holdSeconds` (20 by default), so you have time to watch.

| Step / rule         | `concurrency`                                   | Shows                                  |
| ------------------- | ----------------------------------------------- | -------------------------------------- |
| `write-change`      | `branch` (named, per work item, 1 + 1 waiting)  | Steps sharing a named group            |
| `write-change-test` | `[{ max: 1, waiting: 0 }, branch]`              | Stacking its own limit with a group    |
| `deploy-preview`    | `{ per: "project", max: 1, waiting: 1 }`        | A project-wide limit, waiting and drop |
| `sync-inventory`    | `inventory` (named, per project, 1 + 0 waiting) | A step joining a project-wide group    |
| `audit-stock` rule  | `[{ max: 2, waiting: 0 }, inventory]`           | A schedule rule joining a named group  |

**`ld-concurrency`** (`fields.demo: "concurrency"`). Seed creates three items.
With `--queue-all` and the worker running several Tasks (`work -- -c 4`):

1. On each item, `write-change` and `write-change-test` start together and
   share that item's `branch` group, so one runs while the other waits. The
   Task page of the waiting one names `branch` and links the Task holding
   it; the item's Tasks tab says "Will start when branch has room". Items
   don't block each other: `branch` is per work item.
2. Every item's `deploy-preview` shares one project-wide group: one runs, one
   waits, and the third is dropped. The pipeline catches
   `Scarn.ConcurrencyGroupFull` into `skip-preview`, whose result names the
   group, and the item ends at `preview-skipped`. Which item gets dropped
   depends on timing; raise `holdSeconds` if all three reach `deployed`.

**`ld-concurrency-sync`** is a project automation with two hourly rules in
the project-wide `inventory` group. `sync-inventory`'s step declares the
group, while `audit-stock`'s step doesn't, so its rule adds it. Each run holds
the group for 60 seconds. Seed leaves the automation disabled; Run now works
anyway:

```sh
bun apps/cli/src/index.ts automations run ld-concurrency-sync sync-inventory
bun apps/cli/src/index.ts automations run ld-concurrency-sync audit-stock
```

The second answers 409 `Scarn.ConcurrencyGroupFull` naming `inventory`,
because the first holds it with no room to wait. Starting `sync-inventory` as
a standalone Task (**Start task** on _Runs_) while either runs is dropped the
same way. With the automation enabled and the tick running (see
[Schedules](#schedules)), a rule that comes due while the other holds
`inventory` records `skipped: concurrency group full (named group inventory)`
in its History.

The **Concurrency groups** tab on the _Pipelines & Automations_ page lists
every group with its limit, the steps and schedules that use it, and its live
and waiting counts.

### GitHub import

`ld-github-import.ts` holds the `ld-github-import` project automation, built
with the `@scarn/sdk/library/github` library. Its `import` rule runs the
`import-github` code step every 5 minutes. The step reads `scarn-io/scarn`'s
issues through GitHub's remote MCP server and upserts each one as a `github`
work item keyed `scarn-io/scarn#<number>`, labelled `github`, with GitHub's
own labels in `fields.githubLabels`. The first run reaches back 30 days;
later runs read only what changed since the newest imported update. The
`default` automation skips items labelled `github`, so imports don't start
pipelines.

It needs a GitHub token: any classic or fine-grained token with read access
to public repos' issues works. To try it:

1. Set `SCARN_LOCAL_DEV_GITHUB_TOKEN` and rerun `seed`, which saves it as the
   `GITHUB_TOKEN` project secret. The token stays on the worker; the step's
   container never sees it.
2. Start the worker (`work`).
3. Select **Run now** next to the schedule, or run
   `bun apps/cli/src/index.ts automations run ld-github-import import` from
   `~/.scarn-local-dev/acme-shop`.

Run it again and items whose issue hasn't changed come back unchanged.
Seed leaves the automation disabled, so it doesn't fail every 5 minutes
without a token; enable it with
`bun apps/cli/src/index.ts automations enable ld-github-import` to have the
tick run it. Without the secret, a run fails at startup with
`SCARN_ENVIRONMENT_UNRESOLVED`.

### Slack

`ld-slack.ts` holds the `ld-slack` project automation. Its `answer-mentions`
rule starts `ld-slack-request` for every `@scarn` mention in a channel the
bot is in, with the mention's text as `request` and its `channelId`, `ts`
and `threadTs`. Every matching `integrations.slack.mention` rule fires, so
another automation's mention rule would start its own run alongside.

The pipeline does its own Slack work through Slack MCP code steps
(`slack-steps.ts`): `slack-ack-mention` reacts 👀 on the mention,
`screen-request` judges the request, safe ones go to `answer-request`, and
`slack-post-in-thread` posts the answer (or the screen's refusal) in the
thread. Scarn posts nothing itself: a run that fails before posting is
silent in Slack, and nothing is posted when a run ends. The Slack steps act
as the project's Slack MCP connection, so they need one; seed doesn't
create it, and the server holds Slack MCP sign-in back for now, so until
then the run fails at the ack step.

The rule keys both its `conversation` and its `concurrency` by the thread
(`slack:<channel>:<thread ts>`). A follow-up mention in the same thread
starts a new run whose agent steps resume their sessions from the previous
turn: screening judges "ok, do that then" knowing what "that" was. Each
thread has one run at a time, with up to 10 mentions held behind it; a
mention past that shows as `skipped: concurrency_full` in the project's
deliveries.

Seed enables the automation, but it only fires once the project has a Slack
integration: set the `SLACK_*` variables in the root `.env`, connect Slack
from the project's integrations page, invite the bot to a channel, and
mention it there with the worker running (`work`).

### Adding a demo

1. Add `ld-<name>.ts` in the pipeline-builder folder, with any new steps in
   `steps.ts`. Declare the work-item data it needs as its `input`.
2. Add a `{ when: (r) => equal(r.workItem.fields.demo, "<name>"), to: (r) => ldName({ ... }).on(r.workItem) }`
   route to `default.ts`, binding the input from `r.workItem`.
3. Add work items with `fields.demo: "<name>"` and an `expect` to
   `src/work-items.ts`.
4. Rerun `seed`.

## Layout

```
packages/local-dev/src/
  seed.ts, work.ts,      entrypoints
  worker.ts
  config.ts              env-overridable constants
  guard.ts, auth.ts      localhost guard; profile or dev-login
  project.ts, repo.ts    find-or-create project; rebuild bare repo + checkout
  cli.ts                 runs `bun apps/cli/src/index.ts <args>` in the checkout
  work-items.ts          the fixture list; seed-work-items.ts upserts it
  pull-inventory-catalog.ts  regenerates ld-codestep-with-mcp's typed inventory catalog
  local-test-project/.scarn/pipeline-builder/   pipeline sources (edit these)

~/.scarn-local-dev/
  template-mirror.git/   cached mirror of the template
  acme-shop.git/         bare repo, the project's gitUrl. Worker branches land here
  acme-shop/             checkout where `work` runs (generated, don't edit)
```

The editing loop: change files in `src/local-test-project`, then rerun `seed`.
The checkout is generated output, so edits there are lost on the next seed.

## Environment overrides

| Env                             | Default                                              |
| ------------------------------- | ---------------------------------------------------- |
| `SCARN_BASE_URL`                | `http://localhost:3000`                              |
| `SCARN_LOCAL_DEV_DIR`           | `~/.scarn-local-dev`                                 |
| `SCARN_LOCAL_DEV_TEMPLATE_REPO` | `https://github.com/scarn-io/demo-shop-template.git` |
| `SCARN_LOCAL_DEV_TEMPLATE_REF`  | `main`                                               |
| `SCARN_LOCAL_DEV_EMAIL`         | `local-dev@scarn.local` (only used with no profile)  |
| `SCARN_LOCAL_DEV_API_KEY`       | `ld-sandbox-not-a-real-key-7f3a` (the seeded secret) |
| `SCARN_LOCAL_DEV_GITHUB_TOKEN`  | unset (`ld-github-import`'s `GITHUB_TOKEN` secret)   |

The scripts load the root `.env`, which supplies `DATABASE_URL`.

## Caveats

- Rerunning `seed` wipes any runs you were inspecting.
- `errors-sleep` takes about 2 minutes, until its step timeout fires.
- `ld-agent-ask` (an agent that asks mid-task) isn't built yet.
- Running `pipelines build` inside `src/local-test-project` writes `ld-*.json`
  files there. They're gitignored.
