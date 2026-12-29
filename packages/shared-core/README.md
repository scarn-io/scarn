# @scarn/shared-core

Logic that both the server (`core`) and a client runtime (worker, CLI,
OpenCode plugin, studio) need. Only code that both sides use goes here.

## Where a format lives

A definition format's zod schema lives in the slice whose logic uses it:

- **Here**, if a client runtime reads it: the pipeline and automation
  documents, the environment parts the worker checks, step formats, managed
  connection names, and the files the plugin leaves for the worker.
- **In `core`**, if only the server reads it: the environment content
  format, named concurrency groups and project connectors (each in its
  slice's `contracts/`).

The SDK imports no `@scarn/*` workspace package. The publish routes embed
these schemas as their bodies, `bun run openapi:generate` writes them to
`openapi.json`, and the SDK types its authoring output with the generated
types (re-exported from `@scarn/sdk/client`). The server checks the format
at push. Where an SDK authoring helper still needs a rule, it keeps a small
copy, and a `tests/<area>/sdk-copies.test.ts` here runs both copies on the
same cases. Protocols between user code and the worker (step bridge, MCP
bridge, artifacts, artifact markers) stay in the SDK's `./contracts/*`,
because user code speaks them through the SDK.

Stored readers (`*-stored.ts` in `core`) may only type-import this package;
they keep frozen copies of the shapes they read
(`docs/persistence/json-columns.md`). `tests/boundary.test.ts` checks that
this package depends on no server-only package and that `./pipelines` and
`./automations` reach no Node builtin. See `docs/ddd.md` ("Changing a
definition format") for how to change one.

## Entry points

- `@scarn/shared-core/pipelines`: the pipeline document format (zod schema,
  built-in schemas) and its logic, meaning the validator, condition
  evaluator, reference resolver and graph helpers. It
  is a separate entry so browser bundles (`pipeline-studio-ui`) don't pull
  in the formatters below.
- `@scarn/shared-core/automations`: the automation document format (zod
  schema, events, cron and timezone checks via `croner`) and its validator.
- `@scarn/shared-core/steps`: step-definition formats the server and the
  worker both read: health checks (`healthChecksSchema`, OpenAPI
  `HealthCheck`) and repository access (`repoConfigInputSchema` and
  `repoConfigSchema`, OpenAPI `RepoConfigInput` and `RepoConfig`, with
  `resolveRepoConfig`) and MCP servers (`openCodeMcpServersSchema`,
  OpenAPI `McpServer`, with the `{env:…}` placeholder helpers and
  `McpMachineKey`), which the step upsert route embeds and the worker
  runs, plus `checkStepHealthCheckFormats`, `checkStepRepoFormats` and
  `checkStepMcpServerFormats` for the local studio. It also holds a code
  step's package entrypoint (`packageEntrypointSchema`), which the server
  stores on the step definition and the worker installs.
- `@scarn/shared-core/task-files`: the files an agent's tools leave in the
  run's workspace for the worker: the grant request
  (`.scarn/grant-request.json`, `grantRequestSchema`), the work item changes
  (`.scarn/work-item-changes.json`, `WorkItemChange`) and the artifact
  submissions (`.scarn/current-execution/artifacts.json`, with
  `applyArtifactSubmissions`). These are formats and pure checks only;
  reading and writing the files is in `@scarn/opencode-plugin`
  (`src/task-files/`) and the worker.
- `@scarn/shared-core/connections`: managed MCP connection formats the
  server, the worker and the CLI all read: the connection name
  (`managedConnectionNameSchema`, OpenAPI `ManagedConnectionName`, embedded
  in the managed-connection routes and in `McpConnectionAuth`),
  `normalizeMcpResourceUrl`, the CLI's loopback sign-in constants and the
  connector catalog's ids (`CATALOG_CONNECTOR_IDS`, which the step summary
  route reports as `connectors[].id`). The SDK keeps internal copies of the
  name format, the URL normalization and the catalog ids;
  `tests/connections/sdk-copies.test.ts` runs each copy next to its
  original.
- `@scarn/shared-core/environment`: the environment parts the worker checks
  too (env vars, managed runtime ids, devcontainer config path, OCI image
  ref, environment name and runtime), the worker's environment payload and
  `resolveEnvironment`, and `checkStepEnvironmentFormats` for the local
  studio. The environment content format itself is core's.
- `@scarn/shared-core/git-url`: git remote URL identity and display. No
  `node:` imports, because `apps/next` uses it in the browser.
- `@scarn/shared-core/render`: renderers for the files a project's setup
  writes.
- `@scarn/shared-core/mcp-codegen`: the MCP tool lock and catalog codegen
  behind `scarn mcp pull`.
- `@scarn/shared-core/work-polling`: the worker's claim-poll ceiling, which
  the server's presence window derives from.
- `@scarn/shared-core`: the gather-and-format logic behind the CLI's
  read commands, described below.

## Read commands

Fetch-and-format logic for the agent-facing debugging commands (`scarn runs`,
`scarn work-items`, and task logs), read through the Scarn API with a
caller-supplied authenticated client. Each command has a `gather*` function
that returns plain data (what `--json` prints) and a `format*` function that
renders it as text ending in a `→ scarn …` next-command hint, e.g.
`gatherRunList` / `formatRunList` (`src/gather-runs.ts`,
`src/format-runs.ts`). Each takes a narrow client type (`RunReadClient`,
`WorkItemReadClient`, `TaskLogsClient`) rather than the whole generated
client. `loadTaskLogLines` and `formatLogs` load and render a task run's
logs; the worker uses `loadTaskLogLines` too.

This package owns the logic, not the CLI command, because two different
"apps" — the CLI today, an MCP server later — need the same behavior, and
this repo's convention is that `apps/*` stay thin argv/protocol wrappers
while `packages/*` hold the reusable logic (e.g. `pipelines push`/`pipelines
pull`'s real logic lives in `packages/worker`, not inline in
`apps/cli/src/commands/pipelines.ts`).

## Why not `@scarn/sdk` or `packages/worker`?

Three packages in this repo talk to the Scarn API; each has a different
audience and a different reason to exist:

| Package                                             | Audience                                                                                                                | Abstraction level                                                                          | Release blast radius                                                |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `@scarn/sdk`                                        | External pipeline-definition authors, published to npm                                                                  | Raw generated HTTP client (`createScarnClient`) plus pipeline-definition authoring helpers | Public: a breaking change ships to every consumer outside this repo |
| `packages/worker`                                   | The CLI's write-side executor — devcontainer/Docker orchestration, running a step, pushing/pulling pipeline definitions | Built on `@scarn/sdk`, adds auth, project config, and the whole Task runtime               | Internal, but large — depended on by `apps/cli` directly            |
| `packages/shared-core` (this package's root export) | A human or agent debugging why a pipeline run did what it did — read-only                                               | Built on `@scarn/sdk`, adds fetch-resolve-format logic for read-heavy flows                | Internal, narrow — no devcontainer/Docker/runtime dependencies      |

`@scarn/sdk` is a _published_ package for pipeline-definition authors —
different audience, different release discipline — so read logic
that only this repo's own CLI/MCP surface consumes doesn't belong there.

`packages/worker` is chartered as the write-side executor: it orchestrates
devcontainers and Docker to actually run a step. A lightweight future MCP
binary that only wants to answer "why did this run fail" shouldn't
have to pull in that whole runtime just to read a run's status — the
same reasoning that already keeps `packages/worker` (also built entirely on
`@scarn/sdk`) out of `@scarn/sdk` itself applies one level up here.

The read code depends only on `@scarn/sdk` for the generated client's
type (`ReturnType<typeof createScarnClient>`) — callers resolve
authentication and construct the client themselves (see
`apps/cli/src/lib/cli-api-client.ts`'s `connectApi`) and pass both in.
