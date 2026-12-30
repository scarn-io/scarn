# Scarn pipeline SDK reference

The TypeScript SDK (`@scarn/sdk`) for step, pipeline and automation files,
verified against the shipped SDK. Prefer these shapes over anything you infer
from memory.

Code fences are tagged. A plain `ts` fence is a complete file that compiles as
written. A `ts fragment` fence is a partial illustration of one field or one
call — it will not compile on its own, so read it, do not paste it.

Imports:

```ts
import {
  defineStep,
  Env,
  Features,
  Runtime,
  z,
} from "@scarn/sdk/steps";
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import {
  definePipeline,
  decision,
  succeed,
  fail,
  equal,
} from "@scarn/sdk/pipelines";
import { defineAutomation, onEvent } from "@scarn/sdk/automations";
import { defineEnvironment } from "@scarn/sdk/environments";
```

## 1. Steps — `defineStep`

A step is one unit of AI work: a prompt, an optional typed input, and a typed
result. Pipelines read the result directly (§3), so a step declares nothing
extra for routing.

```ts
import { defineStep, Env, Features, Runtime, z } from "@scarn/sdk/steps";

export const investigate = defineStep({
  key: "investigate", // stable identity; never reuse for a different job
  name: "Investigate",
  description: "Find the root cause from logs and data.",
  status: "active",
  environment: {
    runtime: Runtime.host(), // default: Runtime.devcontainer()
    vars: () => ({ READONLY_DB_URL: Env.inherit() }),
  },

  agentPrompt: ({ input, env }) => `
Investigate the reported problem, scoped to ${input.accountRef}.
The read-only database is at ${env.READONLY_DB_URL}.
`,

  // Optional on purpose: a pipeline may call this step with no args at all
  // (see §3). A required field here forces every transition into the step
  // to supply it.
  input: z.object({
    accountRef: z.string().nullable().optional(),
  }),

  // A pipeline routes on `severity` and passes `findings` and `rootCause`
  // on to later steps, all straight from this result.
  result: z.object({
    findings: z.string(),
    rootCause: z.string(),
    severity: z.enum(["low", "high", "critical"]),
  }),

  // Failures this step can report by name, so a pipeline can retry or catch
  // them (§4). Built-in `Scarn.*` errors need no declaration.
  errors: ["NoAccess"],

  features: [Features.notifications()],
});
```

### Field notes

- **`agentPrompt`** — a string, or a function `({ input, env, scarn }) => string`.
  Interpolations compile to `{{input.x}}` / `{{env.X}}` / `{{scarn.artifactsDir}}`
  tokens that are substituted at execution time.
  - `input.x` only type-checks when the `input` schema declares `x`. With no
    `input` schema, `input` is opaque and any property access is a type error.
  - The step's full resolved input JSON is shown to the agent regardless.
    Interpolation is for emphasis and for weaving a value into a sentence.
  - `scarn.artifactsDir` is the directory the execution collects artifacts
    from (traces, screenshots, reports). It already ends in a separator.
    Prefer telling the agent to submit files with `scarn-submit-artifact`
    (with `name` for an undeclared file), which needs no path.
- **`input`** — the args a pipeline passes when it calls this step
  (see §3). Each key is type-checked against the call. With no
  `input` schema, or only optional fields, the step can be used bare.
- **`result`** — the schema the agent's structured answer must satisfy. A
  pipeline reads it as `r.result` to route (§4) and to pass values on (§3).
  Pass a later step a whole earlier result (`r.result`) rather than copying it
  field by field, and share the `z.object` between the two steps.
- **`errors`** — the names of failures this step can report, for a pipeline's
  `.retry` and `.catch` (§4). Omit it when nothing needs to handle a specific
  failure.
  - **Files a later step or a comment needs** are declared as artifact fields:
    `z.artifact({ accept: [...ArtifactTypes.video, ".gif"] }).nullable()`
    (`ArtifactTypes` is exported next to `z`; `accept` lists lower-case
    extensions with a dot). The agent fills the field by calling
    `scarn-submit-artifact` with `field: "<fieldName>"`; tell it to in the
    prompt, and never to write the path into its findings. Keep the field
    `.nullable()` so a run without the file still succeeds, and route on
    `exists(r.result.<fieldName>)`. An artifact field cannot be inside an
    array.
  - **Showing the file in a comment:** in a `work_item_platform_comment`
    body, `Artifact.embed({ step, path: "<fieldName>" }, { caption })` on its own
    paragraph shows it inline where the platform can (Jira) and links to it
    otherwise; `Artifact.link(..., { label })` always links. If the file is
    missing the comment is not drafted.
- **`features`** — `Features.notifications()` adds the `$scarn_notifications_v1`
  result field and the matching prompt section. Use it instead of
  hand-writing a notification schema. `Features.workItems.*` grants the
  agent work item actions; a step started by a schedule (§5) may only have
  `project` grants, such as
  `Features.workItems.create({ scope: "project", labels: ["acme"] })`.
- **`environment`** — `{ runtime?, vars?, repo? }` inline, or a named
  environment (see "Named environments" below), how the step runs. Declare `vars`
  before `agentPrompt` so its keys are typed into the prompt's `env`.
  - `runtime`: `Runtime.devcontainer()` (default) clones the repo and runs inside
    the project devcontainer. `Runtime.devcontainer({ config: ".devcontainer/alt/devcontainer.json" })`
    launches that repo-relative file instead (full path, basename
    `devcontainer.json`; there is no fallback if it is missing).
    `Runtime.host()` runs with no repo and no Docker; use it for classification,
    scoring, and any investigation that only needs MCP tools.
    `Runtime.image("mcr.microsoft.com/playwright:v1.57.0-noble")` clones the
    repo into a prebuilt OCI image (`[registry/]name[:tag][@digest]`; invalid
    refs throw), used as built: no setup commands, its default user. It needs
    `/bin/sh` (distroless fails). Private registries use `docker login <host>`
    on each worker machine. The first run on a machine pulls it. Agent and MCP
    tool steps only; a code step uses `Runtime.managed.bun1()` or
    `Runtime.devcontainer()`. Need setup commands? Use a devcontainer.
  - `vars`: `({ input }) => ({ NAME: value })`, the env vars injected into the
    step. A plain string is a value, `Env.inherit()` reads the worker's own
    variable of that name, and `Env.secret("NAME")` reads a project secret
    (see "Secrets" below). Never write a secret value into a step file.
    By default a variable reaches the agent only. `applies: "setup"` on
    `Env.value` or `Env.inherit` hands it to `devcontainer up` instead, so the
    repo's `initializeCommand` sees it (`"both"` does both). It is not added
    to the container; the repo's `devcontainer.json` forwards it with
    `${localEnv:NAME:default}` if the container needs it. For example, a step
    that never touches sub-repos sets
    `INIT_SUBREPOS: Env.value({ value: "false", applies: "setup" })` and the
    repo has `"containerEnv": { "INIT_SUBREPOS": "${localEnv:INIT_SUBREPOS:true}" }`.
    Not allowed on `Runtime.host()` steps or in a connector's `backend`.
  - `repo`: what the step does to the repository, from the `Repo` export of
    `@scarn/sdk/steps`. A devcontainer step defaults to
    `Repo.readWrite()` (work branch, commit and push when the step succeeds; a
    failed push fails the step). `Repo.readOnly()` still clones and checks out the
    base but creates no branch, commits and pushes nothing; set it on every
    step that doesn't need to keep changes to the repository (analysis,
    triage, review, reproduction, proposals). `Repo.commit(sha)` is `readOnly`
    on one exact commit instead of a branch, for CI:
    `repo: ({ input }) => Repo.commit(input.sha)`, a full SHA; a commit the
    remote lacks fails with `Scarn.CommitNotFound`. A `readWrite` step has side
    effects, so it needs a `decision` before it (§4). `Repo.readWrite({ message,
    onPushFailure })` sets the commit message and, with `onPushFailure: "warn"`,
    lets a failed push be logged instead of failing the step. A message may
    use `input` and `result`, so it is a function:
    `repo: ({ result }) => Repo.readWrite({ message: \`fix: ${result.summary}\` })`.
    By default (`gitCredentials: "auto"`), if the worker has git credentials
    on, git inside the container gets the worker machine's git credentials
    for the repo's host, so private submodules in `postCreateCommand` and
    private git dependencies just work. That credential may be able to push,
    and the agent can read it; `git push` from the container is blocked only
    as a guardrail. For a step that fetches no other private repos and
    shouldn't see the credential, write
    `Repo.readOnly({ gitCredentials: "none" })` or
    `Repo.readWrite({ gitCredentials: "none" })`.
    **Branches** are repo settings too; environments and workers have none.
    `baseBranch` is the branch to start from, a one-line template with
    `input` and `env` (a non-secret var declared in the step's environment's
    `vars`), never `result` or `workItem`. A set `baseBranch`
    always wins; unset, the step starts from the previous step's work branch,
    else the worker's or project's base, else the remote default.
    `workBranch: WorkBranch.base()` (readWrite only; `WorkBranch` is exported
    next to `Repo`) commits onto the branch the step started from
    instead of a new `scarn/<key>-<id>` branch; it needs an explicit
    `baseBranch` or a previous step's branch, never forces a push, and steps
    sharing a branch shouldn't run at once. Declare `environment` before `repo`
    so `env` is typed:
    ``repo: ({ env }) => Repo.readWrite({ baseBranch: `ephemeral-${env.TICKET_NUMBER}`, workBranch: WorkBranch.base() })``.
    Only set these when the user asks for a specific branch.
    A `Runtime.host()` step without `repo` also counts as `readWrite`, so give
    it `Repo.readOnly()` as well. Leave `repo` off only on a step that must
    keep its changes with the defaults.
- **Repo config first, step config second.** A step already runs with the
  repository's own `.devcontainer/`, `.opencode/` and `.scarn/`. Anything
  every step needs belongs there, not copied into each step. Put in a step only
  what is about that step: its runtime, its `vars`, its `repo`, the connectors
  it mounts and its health checks. Steps have no `plugins` option: OpenCode
  plugins go in the repository's `.opencode/opencode.json`, which every step
  loads. That file is outside this directory, so if a plugin is needed, tell
  the user what to add rather than editing it.
- **`connectors`** — the MCP servers this step runs with, each a
  `defineConnector` (see "Connectors — `defineConnector`" below). A step gets
  **only** the servers it lists in `connectors`: every server the repository
  defines (see the files below) is turned off for a step that does not list
  it, even one in `.opencode/opencode.json`. `defineConnector` is the only way
  to give a step an MCP server or an MCP health check. `.opencode/tools/` custom tools are not MCP
  servers and still load for every `workspace` step. Skills are not chosen per
  step either: every skill under `.claude/skills/`, `.agents/skills/`,
  `.opencode/skill/` or `.opencode/skills/` in the repository is available to
  every `workspace` step.

### Named environments — `defineEnvironment`

The runtime and `vars` several steps share. Export it
from a file here (usually `environments.ts`); `push` uploads it before the
steps.

```ts
import { defineEnvironment, Env, Runtime } from "@scarn/sdk/environments";

export const frontend = defineEnvironment({
  name: "frontend", // [a-z0-9][a-z0-9-]*, unique in the project
  runtime: Runtime.devcontainer({ config: ".devcontainer/frontend/devcontainer.json" }),
  vars: { NODE_ENV: "development", NPM_TOKEN: Env.secret("NPM_TOKEN") },
});

export const webAppBrowser = defineEnvironment({
  name: "web-app-browser",
  runtime: Runtime.image("mcr.microsoft.com/playwright:v1.57.0-noble"),
  // Machine-only, as the user asked: each worker sets it in .scarn/.env.
  vars: { LOCAL_DEV_API_KEY: Env.inherit({ secret: true }) },
});
```

- `vars` is a record only: no `({ input }) => …`, no `{{input.…}}`.
- A step references it by handle (`environment: frontend`) or by name
  (`environment: "frontend"`). Prefer the handle: it types the prompt's `env`
  and catches conflicts early. Use the name only for an environment already
  in Scarn and not defined here.
- Choose named when several steps share the setup, or the user wants to
  change it later without re-publishing: new runs use the latest pushed
  version. Choose inline when it belongs to one step or a var uses `input`.

### Connectors — `defineConnector`

Every MCP server a step uses is a connector, built with `defineConnector`
from `@scarn/sdk/connectors`: which server it is, the values it reads from
the environment, and its health checks, written once. Export it from
`connectors.ts`; each step that uses it mounts it under `connectors` in one
line, and adjusts it for that step with the builder methods below.

A connector takes an `id` (lowercase kebab-case, not one of the catalog's
ids such as `github` or `playwright`: push fails with
`CONNECTOR_ID_RESERVED`), a `label`, a one-line `description`, and a
`backend` that says what serves it. Push sends every connector you define
as a project connector; one with `auth` is then connected by the user in
Settings → Connections (or with `scarn connections`).

| `backend`                     | Use it for                                                        |
| ----------------------------- | ----------------------------------------------------------------- |
| `Mcp.ref(name, opts?)`        | A server the repository already defines, by its name in the repository's MCP config |
| `Mcp.local(command, opts?)`   | A server the repository does not define, launched as a subprocess (`[executable, ...args]`); `opts`: `environment?`, `cwd?` |
| `Mcp.remote(url, opts?)`      | A server the repository does not define, reached over HTTP; `opts`: `headers?` |

All three also take OpenCode's `timeout` (`{ startup, catalog, execution }`
in milliseconds), `protocol` and `codemode`. A connector also takes
`healthChecks?` and `auth?`. Prefer `Mcp.ref` whenever the repository
defines the server.

**Define each connector once, and override it per step.** Never write the
same server's checks or values into two steps: copies drift.

```ts
// connectors.ts
import { defineConnector, Mcp } from "@scarn/sdk/connectors";

export const postgres = defineConnector({
  id: "postgres",
  label: "Postgres",
  description: "Query the application database read-only.",
  backend: Mcp.ref("postgres"),
  healthChecks: {
    listSchemas: { tool: "list_schemas" },
    listTables: { tool: "list_tables", args: { schema: "public" }, enabled: false },
  },
});
```

```ts
import { defineStep, z } from "@scarn/sdk/steps";
import { postgres } from "./connectors";

export const triageData = defineStep({
  key: "triage-data",
  name: "Triage Data",
  status: "active",
  agentPrompt: "Use the postgres tools to find the rows behind this report.",
  connectors: { postgres },
  result: z.object({ summary: z.string() }),
});

export const explainData = defineStep({
  key: "explain-data",
  name: "Explain Data",
  status: "active",
  agentPrompt: "Explain the data problem. Query postgres if it helps.",
  connectors: {
    db: postgres
      .enableCheck("listTables")
      .overrideCheck("listSchemas", { timeoutSeconds: 30 }),
  },
  result: z.object({ summary: z.string() }),
});
```

A server the repository does not define is written with `Mcp.local` or
`Mcp.remote`. Use this for a `Runtime.host()` step too: it has no checkout,
so it cannot use an `Mcp.ref`.

```ts
// connectors.ts
import { Auth, defineConnector, Mcp } from "@scarn/sdk/connectors";
import { Env } from "@scarn/sdk/steps";

export const warehouse = defineConnector({
  id: "warehouse",
  label: "Warehouse",
  description: "Query the analytics warehouse.",
  backend: Mcp.local(["<launch command for the server, from the user>"], {
    environment: { WAREHOUSE_URL: Env.secret("WAREHOUSE_URL") },
  }),
  healthChecks: { listTables: { tool: "list_tables" } },
});

export const tracker = defineConnector({
  id: "tracker",
  label: "Tracker",
  description: "Read and file tickets in the internal tracker.",
  backend: Mcp.remote("https://mcp.internal.example/tracker"),
  auth: {
    token: Auth.apiKey({
      label: "API token",
      fields: { token: { label: "Token", env: "TRACKER_TOKEN" } },
      headers: { Authorization: "Bearer {token}" },
    }),
  },
});

export const statusPage = defineConnector({
  id: "status-page",
  label: "Status page",
  description: "Read incidents from the status page.",
  backend: Mcp.remote("https://mcp.status.example/mcp", {
    headers: {
      Authorization: Env.template`Bearer ${Env.secret("STATUS_PAGE_TOKEN")}`,
    },
  }),
});
```

```ts
import { defineStep, Runtime, z } from "@scarn/sdk/steps";
import { tracker, warehouse } from "./connectors";

export const classify = defineStep({
  key: "classify",
  name: "Classify",
  status: "active",
  environment: { runtime: Runtime.host() },
  agentPrompt: "Classify the report. Check the warehouse and tracker if it helps.",
  connectors: { warehouse, tracker },
  result: z.object({ category: z.string() }),
});
```

- `Mcp.ref(name)` — `name` is the server's name in the repository's MCP
  config. The `connectors` key is the name the step runs it under; mounting
  it under a different key (`db` above) aliases it. A connector's `id` only
  labels it in errors and names its tool steps; the `connectors` key names it
  at runtime.
- `command`, `cwd`, `environment` (`Mcp.local`) and `url`, `headers`
  (`Mcp.remote`) become OpenCode v2's `mcp.servers.<name>` fields. A local
  command must be resolvable **inside the execution environment** (the
  devcontainer for `workspace` steps, the worker host for `Runtime.host()`),
  not on the user's laptop. For a Playwright or Postgres server, do not
  invent a command (the health-check catalog, where you have one, covers
  both); there is no single correct invocation.
- Every `environment` and `headers` value is written inline with `Env.*`.
  Write a credential as `Env.secret("NAME")`: the project secret `NAME`,
  saved in Settings → Secrets, which the worker takes from its own
  `.scarn/.env` when set there and otherwise from Scarn (the secret must be
  marked **Can be sent to workers**). Only when the user says a value is
  machine-only, write `Env.inherit({ secret: true })`: it reads the worker's
  variable of the same name as the `environment` key (`from` renames it). A
  plain string is a literal. A header has no key to borrow a name from, so
  its `Env.inherit` names its variable with `from`; build a header from text
  and values with ``Env.template`Bearer ${Env.secret("TOKEN")}` ``, and HTTP
  Basic credentials with `Env.basic(user, pass)`. Raw `{env:VAR}` strings
  are refused. Never put a secret in `command` or `url`.
- A remote server's sign-in usually belongs in `auth` instead (above,
  `tracker`): the user connects it once in Settings → Connections and the
  relay adds the key to each call, so the worker never sees it. A machine
  can still use its own key by setting the field's `env`. A connector with
  `auth` takes no `Env.*` in `headers`.
- Every `Env.*` value in a backend is a **required** worker variable for that
  connector unless it is `Env.inherit({ optional: true })`. `Mcp.ref` takes
  no `environment` or `headers`: a variable the repository's definition
  references as `{env:VAR}` is required automatically.
- `healthChecks` — a record keyed by check name: `{ tool, args?,
  timeoutSeconds?, severity?, serialGroup?, enabled? }`. `tool` is the bare
  tool name; there is no `mcp` field, the step's key supplies it. Checks on
  one server run one at a time; different servers run in parallel.
  `enabled: false` defines a check a step must turn on with `enableCheck`.

Builder methods, each returning a new connector and leaving the original
untouched, so chain them freely off a shared definition:

| Method | Effect |
| --- | --- |
| `.overrideCheck(name, patch)` | Changes `tool`, `args`, `timeoutSeconds`, `severity` or `serialGroup`; `args` is replaced whole |
| `.disableCheck(name)` / `.enableCheck(name)` | Turns one check off or on; the last of the two wins, and a disabled check stays off whatever is overridden |
| `.addCheck(name, check)` | Adds a check for this step only; the name must be new |
| `.disableAllChecks()` | Turns off every check defined so far |

Severity belongs to each check, not the connector: a check is `required`
unless its `severity` is `"warn"`, set in `defineConnector` or for one step
with `.overrideCheck(name, { severity: "warn" })`. A connector's variables
are required unless optional; when one is missing on the worker, the step
fails before launch.

The step's own `healthChecks` holds only `cli` checks and checks on tools that
are not MCP tools (no `mcp` field); every MCP check lives in its
`defineConnector`. A step file that also exports a `defineCodeStep` must keep its
connectors in that file: the code-step container cannot resolve an
extensionless relative import such as `./connectors`.

The worker resolves each `Mcp.ref` against the repository only — never the
user's global OpenCode config — just before launch, first match wins:
`.opencode/opencode.json`, `.opencode/opencode.jsonc`, `opencode.json`,
`opencode.jsonc`, `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`,
`.codex/config.toml` (all at the repository root). Each is converted to
OpenCode's shape, with `${VAR}` and `${env:VAR}` turned into `{env:VAR}`. A
`.vscode/mcp.json` server that reads an `${input:…}` prompt cannot be used,
and a literal credential in a source file is dropped. A `Runtime.host()` step
has no checkout, so it cannot use an `Mcp.ref`: give it `Mcp.local` or
`Mcp.remote` connectors. Push does not check that a ref exists; one that
matches nothing fails the step before launch, listing every file searched.
Only write an `Mcp.ref` for a server you saw defined in one of those files.

**A project connection.** A connector with `auth` signs in through the
project's connection whose `name` is the connector's `id`; people know it by
its `label`. The connection authenticates the server; never write a token,
header or env var for it, and never write a server at a connection's URL
without `auth`. For example, with a connection named `notion`:

```ts
// connectors.ts
import { Auth, defineConnector, Mcp } from "@scarn/sdk/connectors";

export const notion = defineConnector({
  id: "notion",
  label: "Notion",
  description: "Read and edit Notion pages.",
  backend: Mcp.ref("notion"),
  auth: { oauth: Auth.oauth() },
});
// No repository server: remote, with the connection's `url`.
export const notionInline = defineConnector({
  id: "notion",
  label: "Notion",
  description: "Read and edit Notion pages.",
  backend: Mcp.remote("https://mcp.notion.com/mcp"),
  auth: { oauth: Auth.oauth() },
});
```

A connector with `auth` takes no `headers` in its backend, and an
`Mcp.local` backend can't use `auth`. Push works whatever the connection's
state. A run uses a machine key when the worker sets every field `env` of
one `apiKey` method, otherwise the project connection; with neither, the
run fails before launch with `MANAGED_CONNECTION_NOT_READY`.

### Secrets

Never write a secret **value** into a step file: it is pushed to the server,
persisted in the database, and rendered in the UI. Read it with an `Env.*`
value in an `Mcp.local` backend's `environment`, an `Mcp.remote` backend's
`headers` or an environment's `vars` instead, and prefer `auth` for a remote
server's sign-in. Write each credential as `Env.secret("NAME")` unless the
user says it's machine-only, then as `Env.inherit({ secret: true })`.
`Env.secret` reads the worker's `.scarn/.env` first, then the project secret
of that name if it's marked **Can be sent to workers**; `Env.inherit` reads
only the worker (`.scarn/.env` at the repository root, then its own
environment). Both are always masked in logs and never put in the prompt. A
required one that is missing (or withheld) fails the step before launch.

Whenever you introduce an `Env.secret` or `Env.inherit({ secret: true })`
var, in a connector's backend or an environment's `vars`, that is new to
this directory:

1. Ask the user only for the **name** of the variable (or propose a sensible
   one yourself) and how a human obtains the real value — never for the value
   itself.
2. Create `.scarn/.env.example` — a file **one directory up** from here,
   sibling to `.scarn/pipeline-builder/`, not inside it — if it does not
   already exist.
3. Append `VAR=` (an empty value; never a placeholder that looks real) unless
   that exact key is already present.
4. Tell the user, by variable name, in your closing summary: for an
   `Env.secret`, save the project secret in Settings → Secrets and mark it
   **Can be sent to workers** (or set it in a machine's `.scarn/.env`); for
   an `Env.inherit`, copy this file to `.scarn/.env` and fill in the real
   value. Either must be done before any step that reads it can run.

`.scarn/.env` itself is never a file you create or edit — it holds real
secret values, and it is the user's alone to write.

### MCP tool steps — `tools` and `.step()`

A tool step calls one tool on one MCP server, with no LLM: the worker renders
its arguments, calls the tool and returns the result. Use one when the work
is a single call whose arguments come straight from earlier results or the
work item: look up a record, search issues, file a ticket, post a comment.
Use an agent step when the work needs judgement, reading free text, or
several calls whose order depends on what comes back. A tool step is faster,
cheaper and typed end to end; an agent step is flexible.

**1. Pull the server's catalog.** Never write a tool's schema yourself. It
runs from anywhere in the repository (`$SCARN_CLI` is the running CLI):

```sh
"$SCARN_CLI" mcp pull github
```

The name is the server's name in the repository's MCP config (the manifest's
`servers`), the `id` of a connector in this directory, or the `id` of a
connected project connector pushed from elsewhere; pass
`--handle connectors.ts#issues` to pull one connector by export. It lists
the tools and writes `mcp/github.lock.json` and `mcp/github.tools.ts`, which
exports `githubTools`. A manifest server with `lock` is already pulled: bind its
catalog, and pull again only when `lock.drift` is `"drifted"` or the user
asks. `--all` re-pulls every locked server; `--check` writes nothing and
fails when a server's tools changed (for CI). If a pull fails, say why
(the server is the same as for any step: env vars, availability) and do not
write a catalog by hand.

**2. Bind it** with `tools: catalog` on the server's existing
`defineConnector`, which stays the only place its connection is configured.
A tool step runs no health checks, so a connector with checks is rejected:
use `.disableAllChecks()` for tool steps and keep the checked connector for
agent steps.

**3. Write steps** with `.tools.<tool>.step()`:

```ts
// connectors.ts
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import { githubTools } from "./mcp/github.tools";

export const issues = defineConnector({
  id: "issues",
  label: "Issues",
  description: "Search and file GitHub issues.",
  backend: Mcp.ref("github"),
  tools: githubTools,
});
```

```ts
import { z } from "@scarn/sdk/steps";
import { issues } from "./connectors";

// Pass-through: the step's input is the tool's arguments, and its result is
// the tool's. Key: "issues-search-issues" (`<connector id>-<tool>`).
export const searchIssues = issues.tools.searchIssues.step();

// Adapted: the step's own input, mapped onto the tool's arguments.
export const fileIssue = issues.tools.createIssue.step({
  key: "file-issue",
  inputSchema: z.object({
    title: z.string(),
    summary: z.string(),
    labels: z.array(z.string()),
  }),
  args: ({ input, env }) => ({
    owner: env.GITHUB_OWNER,
    repo: "app",
    title: `Bug: ${input.title}`,
    body: input.summary,
    labels: input.labels,
  }),
  environment: { vars: { GITHUB_OWNER: "acme" } },
});
```

- Without `args`, give no `inputSchema`. With `args`, `inputSchema` is
  required (`z.object({})` when the step takes nothing). `args` is typed
  against the tool, so a missing or misspelled argument is a type error.
- `key` defaults to `<connector id>-<tool>`; `name` and `description` default to
  the tool's. Set `key` when one tool backs several steps. `errors`,
  `retry`, `repo`, `status` and `concurrency` are as for `defineCodeStep`.
- Runtime: an `Mcp.local` server runs in the devcontainer, an `Mcp.remote`
  server or one with `auth` in `Runtime.managed.bun1()`, a plain `Mcp.ref` in
  the devcontainer. Only the server runs there; the worker host makes the
  call, so a remote URL must be reachable from the worker, not `localhost`
  inside the devcontainer.
- Push publishes the tool steps your pipelines use, whether exported or not.

**What `args` can express.** `args` runs once, at build time, with stand-ins
for `input` and `env`, and is saved as a template:

- A bare `input.labels` (or `env.X`) passes the value with its type: a
  number stays a number, an array an array. A missing value drops the key.
- Inside a template string (`` `Bug: ${input.title}` ``) the value is
  interpolated as text; a missing or null value becomes `""`.
- `env` is the step's declared non-secret vars. A secret can't be templated:
  give it to the server through its `environment` or `headers` (§1).
- Arithmetic, `<`/`>`/`==` comparisons, method calls
  (`input.title.toUpperCase()`, `input.labels.map(...)`) and spreads
  (`...input`) throw at build time. Compute the value in a `defineCodeStep` before
  the tool step.
- **Truthiness and `===` are not caught.** The stand-in is always truthy,
  never null, and equal to nothing, so `input.x ? a : b`, `input.x && a`,
  `input.x || "default"`, `input.x ?? "default"` and `if (input.x)` build
  without error as if `x` were always set, and `input.x === "a"` is always
  false, whatever the value at run time. Never branch on `input` or `env`
  inside `args`. Instead: make the field optional and pass it bare, so a
  missing value drops the key and the tool's own default applies; or route in
  the pipeline (§4) to two tool steps with different keys; or compute the
  value in a `defineCodeStep`.

**The result.** When the catalog has an `output` (the server declares an
output schema), the result is the tool's `structuredContent`, typed by it:
`r.result.totalCount`. Without one, it is
`{ content: ContentBlock[], structuredContent: object | null }`; to route on
its text, add a `defineCodeStep` that parses it. Either way it is the step's
findings, like any step's result.

**Errors** a tool step can raise, all built in for `.retry` and `.catch`
(§4):

| Error | When |
| --- | --- |
| `Scarn.ArgsError` | The rendered args don't match the tool's input schema; checked before connecting |
| `Scarn.McpToolError` | The tool returned an error; the message is its text |
| `Scarn.McpUnavailable` | The server could not start, connect or initialize, or has no such tool |
| `Scarn.McpOutputInvalid` | `structuredContent` is missing or doesn't match the output schema, or the result is over 1 MiB |
| `Scarn.Timeout` | The call ran past the connector's `timeout.execution` (10 minutes by default) |
| `ManagedConnectionNotReady` | A server with `auth` whose connection isn't ready |

A call that reached the server is never retried for you, because a tool may
not be idempotent. `Scarn.McpUnavailable` is safe to retry; retry
`Scarn.McpToolError` only for a read-only tool:

```ts fragment
searchIssues
  .retry({ on: ["Scarn.McpUnavailable"], maxAttempts: 3 })
  .catch(["Scarn.McpToolError", "Scarn.ArgsError"], (r) =>
    reportFailure({ reason: r.error.message }),
  )
  .next(done),
```

A tool step takes no messages and has no transcript; its logs show the call.

**Several calls, no agent:** a `defineCodeStep` with `connectors: { issues }` gets
`connectors` in its `fn` context: `await connectors.issues.searchIssues(args)`,
typed by the bound catalog, or the untyped
`connectors.issues.call(tool, args)`. A failed call throws one of the
`Scarn.*` errors above; `fail(name, message)` fails the step with a built-in
or `errors` name. The connectors' checks run before `fn`, and an `Mcp.local`
server must be runnable in the step's runtime.

Every code step's `fn` context also has `run: { taskId, pipelineRunId, nodeId,
taskRunUrl }`. Use `run.taskRunUrl` to link back to the run from a comment or
check; retries keep the same link. Every field can be `null`: `pipelineRunId` and
`nodeId` for a standalone Task, `taskRunUrl` when the server has no base URL, and
all four with an older server. An older worker may not pass `run` at all.

## 2. Pipelines — `definePipeline` and `flow`

A pipeline says which step runs first, and for each node, where to go when it
finishes. It is written with `definePipeline` from `@scarn/sdk/pipelines`
and compiled by `scarn pipelines build` into a JSON document.

```ts
import { definePipeline, succeed } from "@scarn/sdk/pipelines";
import { investigate, writeFix } from "./steps";

const done = succeed("done");

export default definePipeline({
  key: "bug-repro-pipeline",
  title: "Bug Repro Pipeline",
  start: investigate,
  flow: [
    investigate.next((r) => writeFix({ investigate: r.result })),
    writeFix.next(done),
  ],
});
```

How to read it:

- **A step is callable.** `writeFix({ ... })` means "go to `writeFix` with
  these args". It runs nothing; it records a target. A step whose input has
  no required fields can also be used bare (`start: investigate`).
- **`start`** is the first node, with its args.
- **`input`** (optional, `z.object(...)`) is what a run starts with; read it
  as `run.input.x` by making `start` and `flow` functions of `run`:
  `start: (run) => investigate({ ticket: run.input.ticket })`,
  `flow: (run) => [...]`. Chain callbacks' `r` has no `run`. With no `input`
  the run's input is `{}`.
- **`flow`** lists at most one **chain** per node: what happens after that
  node finishes. `.next(target)` always goes to one place; `.next({ routes,
  otherwise })` branches (§4). A node with no chain ends its path when it
  finishes: the run ends or, inside a lane, the lane ends. Wiring a node twice
  fails the build.
- **A node's id is its step's `key`.** To run the same step twice in one
  pipeline, give the second one its own id: `investigate.as("re-investigate")`.
- **Terminals.** `succeed("id")` and `fail("id", { error: "NotReproduced" })`
  end the run. They are targets, never chains: they have nothing to wire.
- **Output.** `definePipeline({ output: z.object({ reply: z.string() }) })`
  declares what a run hands back. Every `succeed` then needs args, the
  output: `succeed("answered", (r) => ({ reply: r.result.summary }))`, with
  `r` the `r` of each transition into it, or a literal object.
- **`title`** is optional and shown in the dashboard.
- Chains are values. Building one never changes the step, so one step can be
  imported into two pipelines with different flows.

Per-node settings sit at the start of that node's chain:

```ts fragment
fix
  .settings({ timeoutSeconds: 3600, heartbeatSeconds: 300, maxRuns: 5 })
  .next(done),
```

`maxRuns` caps how many times the node may run in one execution (a loop back
to it counts); going over it raises `Scarn.MaxRunsExceeded` (§4).

`conversation` names the conversation a step's Tasks write to, by a key the
pipeline gets from its input:
`.settings({ conversation: (r) => r.run.input["threadKey"] })`. Visits with the
same key, in any run, share one conversation and take turns in it.

## 3. Args and references

Every callback in a chain receives `r`, the values available at that point.
They are **references**, not the values themselves: `r.result.quality` stands
for "the `quality` field of this node's result, when the pipeline runs". The
build records the path; the server reads it at run time.

| Reference | What it is |
| --- | --- |
| `r.result` | The result of the node this chain belongs to |
| `r.input` | The args that node was called with |
| `r.node(step).result` / `r.node(step).input` | An earlier node's result or args |
| `r.error` | The error, in a `.catch` target only |
| `run.input.x` | The run's input (see §2); the only reference `start` takes |

**Args.** Each arg is either a reference of a matching type or a plain JSON
value (`appUrl: "https://staging.example.com"`). Missing, extra and
wrongly-typed args are type errors. An array may mix references and plain
values (`reviews: [r.result]`); a literal object may not contain references,
so pass the reference itself (`evaluate: r.result`).

**Pass whole results.** The default is to give a later step every earlier
result it could use, each under a field named after the step that produced it,
and to declare each one in the consumer's `input` schema with the
producer's own `result` schema. Copy single fields only when a step needs one
value.

**`r.node(step)` only reaches nodes that ran on every path to this point.** A
node on another branch, or a later one, is a build error. When a value comes
from a node two hops back, either reach for it with `r.node(...)` or pass it
along through each step's input (`r.input.evaluate`).

`{ ...r.input }` passes every field of this node's args on to the next step
unchanged.

```ts
import { definePipeline, succeed } from "@scarn/sdk/pipelines";
import { investigate } from "./steps";

const done = succeed("done");

export default definePipeline({
  key: "scoped-pipeline",
  title: "Scoped",
  // `start` takes plain values; there is no earlier node to reference.
  start: investigate({ accountRef: "acct_1042" }),
  flow: [investigate.next(done)],
});
```

### Traps

- **Callbacks run once, at build time, with references.** JavaScript logic on
  a reference does not do what it looks like: `(r) => r.result.ok ? a() : b()`
  always picks `a`. Use `.next({ routes })` and the condition helpers (§4). A
  reference
  used in a template string, a comparison or arithmetic throws at build time,
  and a field read but never used fails the build.
- **A pipeline does not read the work item.** Nothing is added to a step's
  input for you: no `input.workItem`, no `input.workItemComments`, and there
  is no pipeline reference to the work item's title, description or form
  fields. Declare what the run needs in `input`; the automation rule that
  starts it binds it (`triage({ ticket: r.workItem.platformKey })`).
  A run may have no work item at all (a schedule, or `scarn pipelines run`
  without `--work-item-id`): its steps then get only `project` grants. An agent reads
  its work item live with `scarn-get-work-item`, so its prompt should say to.
- **A repo template reads the step's input, never the work item.** `message`
  takes `{{input.…}}` and `{{result.…}}` tokens; `baseBranch` takes
  `{{input.…}}` and `{{env.NAME}}`. To name a ticket in a branch or commit,
  declare it in the step's `input` schema and have the automation rule bind it
  (`fix({ ticketKey: r.workItem.platformKey }).on(r.workItem)`):
  ``repo: ({ input }) => Repo.readWrite({ message: `fix: ${input.ticketKey}` })``.
  `{{workItem.…}}` tokens fail the build.

## 4. Branching, decisions, lanes and errors

### Conditions — `.next({ match?, routes, otherwise? })`

```ts fragment
evaluate.next({
  routes: [
    {
      label: "Too little detail",
      when: (r) => lessThan(r.result.quality, 0.1),
      to: (r) => requestDetails({ evaluate: r.result }),
    },
    {
      label: "Critical",
      when: (r) => equal(r.result.severity, "critical"),
      to: pageOncall,
    },
  ],
  otherwise: {
    label: "Investigate",
    to: (r) => investigate({ evaluate: r.result }),
  },
}),
```

Routes are checked in order; the first whose `when` matches wins, and
`otherwise` catches the rest. `otherwise` is optional: when no route matches
and there is none, the path ends, as if the node had no chain. A route may
leave out `when` only when it is the only route. This is `match: "first"`,
the default (see Splits for `"all"`). A condition is built with a helper from `@scarn/sdk/pipelines`, never with a
JavaScript operator (`r.result.quality < 0.1` is a type error):

- Compare: `equal`, `notEqual`, `lessThan`, `lessThanInclusive`,
  `greaterThan`, `greaterThanInclusive`, `contains`, `startsWith`,
  `endsWith`, `matches`, `before`, `after`. The right side is typed against
  the left (`greaterThan` only on numbers, `before` only on dates).
- Presence: `exists(ref)` is true when the value is present and not null; use
  it on nullable fields, artifact fields above all. `isEmpty(ref)` for an
  empty string or array.
- Combine: `all(a, b, ...)`, `any(a, b, ...)`, `not(c)`.
- Over a list: `some(list, (x) => cond)`, `every(...)`, `none(...)`.
- Aggregate: `sum`, `avg`, `min`, `max`, `count` take a list of refs
  (`avg([r.result.a, r.result.b])`) or a list and a field
  (`avg(r.input.reviews, (x) => x.confidence)`), and go on the left of a compare.
  Prefer several narrow scores and an aggregate over one holistic number.

```ts fragment
all(
  greaterThanInclusive(r.result.reproductionConfidence, 0.8),
  exists(r.result.reproVideo),
)
```

### Labels and overrules — `label`, `overridable`

**Label every route.** `label` (at most 80 characters, unique within one
`next`) is what a person sees on the run page and passes to `scarn runs
route --label`. To label `otherwise`, write it as `{ to, label }`.

A route is **binding** unless it's marked `overridable: true`. A person can
**overrule** an overridable route on a step visit it routed: they pick the
routes the run should take instead and give a reason. The step's result is
kept and the agent isn't run again; the run carries on from the new route.

- **Mark a threshold over an agent's judgement** — a confidence, quality,
  severity or risk score. A person who reads the trace may disagree with the
  number. Usually mark the whole `next` (`next.overridable`), so the person
  can move the run either way, `otherwise` included. To mark one route only,
  put `overridable: true` on it, or on `otherwise` written as an object.
- **Never mark a policy gate**: an approval, "tests must pass", a
  permission or budget check. Those rules exist so no one routes around
  them; that's why rules are binding by default.
- **Under `match: "all"`**, each conditional route is its own judgement, so
  mark it on the route. A route without `when` always runs and can't be
  overridable (the build rejects it; `next.overridable` skips it).
- **Never on a decision's `next`.** A person already picks the route there;
  the build rejects `overridable` on a wait.

```ts fragment
investigate.next({
  overridable: true,
  routes: [
    {
      label: "Reproduced",
      when: (r) => greaterThanInclusive(r.result.confidence, 0.8),
      to: (r) => failingTest({ investigate: r.result }),
    },
  ],
  otherwise: { label: "Not reproduced", to: notReproduced },
}),
```

An overrule happens after the run has gone on. Where the run should **stop
and ask** before it goes on, add a `decision` node instead — and only there.

### Decisions — `decision`

`decision("id", { actions })` is a node that waits for a person to pick one of
`actions` in the dashboard. Each action is a button, in key order, with a
`label`; the person can also write a body, which an action marks `body:
"required"` (the default is `"optional"`). The result is `{ action, body }`:
`action` is one of the keys, `body` the trimmed text or `null`. Route on
`r.result.action`; `r.result.body` can be passed on like any other value:

```ts fragment
const reviewFix = decision("review-fix", {
  actions: {
    approve: { label: "Approve" },
    revise: { label: "Request changes", body: "required" },
    reject: { label: "Reject" },
  },
});

proposeFix.next((r) => reviewFix({ proposal: r.result })),
reviewFix.next({
  routes: [
    {
      when: (r) => equal(r.result.action, "approve"),
      to: (r) => fix({ plan: r.node(proposeFix).result }),
    },
    {
      when: (r) => equal(r.result.action, "revise"),
      to: (r) =>
        proposeFix({ ...r.node(proposeFix).input, feedback: r.result.body }),
    },
  ],
  otherwise: fixRejected,
}),
```

**A decision before every side effect.** A step has side effects when it
holds a grant other than `read` (a comment, a label, an update…) or has a
`readWrite` repo, which is what a step without `repo` gets. Every path from
`start` to such a step must pass through a decision's routes; a decision's
`catch` doesn't count, since nobody decided. Building warns
`PIPELINE_UNGATED_SIDE_EFFECT` on each step a run can reach without one. Give
steps that don't need to keep changes `repo: Repo.readOnly()`, and put one
decision in front of the steps that post or commit, as `reviewFix` gates `fix`
above. `Features.notifications()` drafts are approved by a person before they
are posted, so they don't count.

`revise` loops back: `proposeFix` runs again with the feedback, and the
person decides again. A loop through a decision has no default limit; add
`maxRuns` (see Loops) only if the user asks for a cap. The args it is called
with are shown to the person deciding. `decision("id", { input:
z.object({...}), actions })` types them.

### Loops

A transition may point back at an earlier node. A loop has no default limit.
To cap one, set `maxRuns` in that node's `.settings` and catch
`Scarn.MaxRunsExceeded`:

```ts fragment
fix
  .settings({ maxRuns: 3 })
  .catch(["Scarn.MaxRunsExceeded"], gaveUp)
  .next({
    routes: [{ when: (r) => equal(r.result.testsPass, true), to: done }],
    otherwise: (r) => fix({ ...r.input, previousAttempt: r.result }),
  }),
```

### Retry and catch

`.retry({ on, maxAttempts })` re-runs the node when it fails with one of the
named errors, up to `maxAttempts` attempts per turn in total (the first
included, so `1` never retries). `.catch(on, target)` goes somewhere else instead; its callback's
`r` has `error` and `input`, and no `result`. Both come after `.settings` and
before `.next`. `on` lists built-in errors (`Scarn.All`,
`Scarn.StepFailed`, `Scarn.HealthCheckFailed`, `Scarn.CommitNotFound`,
`Scarn.Timeout`, `Scarn.HeartbeatTimeout`,
`Scarn.MaxRunsExceeded`, `Scarn.ConditionError`, `Scarn.ArgsError`, and a
MCP call's `Scarn.McpToolError`, `Scarn.McpUnavailable`,
`Scarn.McpOutputInvalid`) and
the names in the step's own `errors`; anything else is a type error.

```ts fragment
investigate
  .retry({ on: ["Scarn.HeartbeatTimeout"], maxAttempts: 2 })
  .catch(["NoAccess"], (r) => askForAccess({ reason: r.error.message }))
  .next(done),
```

### Splits and merges — `match: "all"`, `each` and `.partial`

A **split** runs work side by side in **lanes**. `.next({ match: "all",
routes, otherwise? })` takes **every** matching route as a lane; a route with
no `when` always runs, `otherwise` only if no `when` matched.
`each(list, { maxConcurrency?, toleratedFailures? }?, (item) => target)` runs
a lane per item, only as a `next` target. A lane ends at a **merge**:
`step.partial(args)` hands `step` part of its args, and `step` runs **once**,
after every lane that can reach it:

```ts fragment
triage.next({
  match: "all",
  routes: [
    { to: (r) => reproduce({ summary: r.result.summary }) },
    {
      when: (r) => equal(r.result.category, "security"),
      to: (r) => notifySecurity({ summary: r.result.summary }),
    },
    { to: (r) => each(r.result.pages, {}, (url) => screenshot({ url })) },
  ],
}),
reproduce.next((r) => report.partial({ observed: r.result.observed })),
notifySecurity.next((r) => report.partial({ securityNotes: r.result.notes })),
screenshot.next((r) => report.partial({ screenshots: [r.result.url] })),
report.next(done),
```

- Item-lane fields are arrays, `[]` if none arrive; other fields are copied,
  each from one route only. A required field must arrive on every path from
  a `when`-less route (paths to `fail` aside): `observed` may be required,
  `securityNotes` must be optional.
- Every route into a merge is `.partial`. A merge every lane reaches closes
  the split; one only some `all` lanes reach becomes a lane. An `each`
  split's merge must close it.
- No route, no chain, or `succeed` ends a lane quietly; a lane reaching no
  merge is fire-and-forget. A failed `all` lane fails the run; failed item
  lanes count against `toleratedFailures` (`{ count: 0 }` by default).

Build errors: `.partial` outside a split, or a plain route into a merge; lanes
of two routes meeting without `.partial`; a merge field from two routes, maybe
missing yet required, or not an array from item lanes; a node inside and
outside a split; `r.node(x)` past the merge of `x`'s lanes; a `.partial`
route of an `all` node. Type errors: `.partial`/`each` in `start` or
`.catch`, or `.partial` from `each`. No `toleratedFailures` on `all`.

## 5. `default.ts`

The project automation: which pipeline starts when a work item is ready.
Without it, nothing runs automatically. It builds to `default.json`.

```ts
import { contains, equal } from "@scarn/sdk/pipelines";
import { defineAutomation, onEvent, skip } from "@scarn/sdk/automations";
import bugPipeline from "./bug-pipeline";

export default defineAutomation({
  key: "default",
  title: "Default",
  scope: "project",
  rules: [
    onEvent({
      key: "route-ready",
      event: "workItem.ready",
      routes: [
        { when: (r) => contains(r.workItem.labels, "wontfix"), to: skip },
        { when: (r) => equal(r.workItem.fields.kind, "Bug"), to: bugPipeline },
      ],
      otherwise: skip,
    }),
  ],
});
```

- `workItem.ready`: a top-level item is open with no open blocker (on
  arrival, last blocker closing, reopen). Also `workItem.created`,
  `workItem.label.added` (`r.label`).
- `r.workItem`: `title`, `description`, `labels`, `state`, `fields.<name>`,
  `platformKey`, `id`.
- Targets: a pipeline (a file's default export), called with its `input`
  args when it has required ones (`p({ ticket: r.workItem.platformKey })
  .on(r.workItem)`), a step call, or `skip`.
  First matching route wins, else `otherwise`.
- Every rule needs a `key`, unique within the automation (letters, digits,
  `_`, `-`; not starting with `_` or `-`).
- Started pipelines must be published.
- Push publishes it **disabled**; the user runs
  `scarn automations enable default`.

### Schedules — `event: "schedule"`

Only when the user wants something to run on a timer, such as polling an
external system for new items. A project automation's `schedule` rule starts
one step or pipeline on a cron, with **no work item**. Put it in its own file
(one automation per file, `export default`), not in `default.ts`.

```ts
import { defineAutomation, onEvent } from "@scarn/sdk/automations";
import { defineStep, Features, Runtime, z } from "@scarn/sdk/steps";

export const pollAcme = defineStep({
  key: "poll-acme-api",
  name: "Poll Acme",
  status: "active",
  environment: { runtime: Runtime.host() },
  agentPrompt: `
List Acme tickets updated after \`since\` (all open ones when it is null) and
up to \`until\`. Create a work item for each, with the ticket's id as its
platformKey.
`,
  input: z.object({ since: z.string().nullable(), until: z.string() }),
  result: z.object({ found: z.number() }),
  features: [Features.workItems.create({ scope: "project", labels: ["acme"] })],
});

export default defineAutomation({
  key: "acme-intake",
  title: "Acme intake",
  scope: "project",
  rules: [
    onEvent({
      key: "poll-acme",
      event: "schedule",
      cron: "*/15 * * * *",
      timezone: "UTC",
      to: (r) =>
        pollAcme({
          since: r.schedule.previousScheduledFor,
          until: r.schedule.scheduledFor,
        }),
    }),
  ],
});
```

- `cron`: 5 fields or `@hourly`, `@daily`, `@weekly`, `@monthly`,
  `@yearly`. No seconds field, no `?`, `L`, `W`, `#`. `timezone`: IANA name,
  default `"UTC"`. `concurrency`: `{ max, waiting }`, default
  `{ max: 1, waiting: 0 }`, which skips a run while the last one is open.
  It can also take one `per: "project"` `defineConcurrencyGroup` handle
  (`@scarn/sdk/concurrency-groups`), alone or as
  `[{ max, waiting }, handle]`, to share a limit with steps.
- Targets: a step or a pipeline call, **without `.on(...)`**, or `skip`;
  never `attach`. A pipeline gets its input from `r.schedule` and literals
  (`triage({ ticket: "NIGHTLY" })`); `concurrency` then limits whole runs
  (over `max` open, a run is held as `queued` up to `waiting`, else skipped),
  and its `self`/`children` grants don't apply (push warns).
- `r.schedule`: `key`, `scheduledFor` (the cron time this run is for),
  `previousScheduledFor` (the last **succeeded** run's `scheduledFor`, `null`
  before the first) and `timezone`. Pass both times as the window to poll;
  a failed run widens the next window, so nothing is lost.
- The step may only have `project` grants: `self` and `children` grants fail
  publishing. `Features.workItems.create({ scope: "project", labels })` lets
  it create top-level work items; tell the agent to give each a `platformKey`,
  the source system's stable id. A key the project already has returns the
  existing item and fires nothing, so the agent need not check for duplicates.
  At most 100 per run.
- At most 20 schedules across a project's enabled automations.
- Missed times collapse into one run; nothing is backfilled. Publishing or
  enabling never fires at once.
- To test it, the user runs `scarn automations run acme-intake poll-acme`
  (works while disabled), then `scarn automations enable acme-intake`.

## 6. Invariants — the things that actually break

1. Each node has at most one chain in `flow`; `succeed` and `fail` have none.
   A node wired twice fails the build. A node with no chain ends its path.
2. A chain is finished by `.next(target)` or `.next({ match?, routes,
   otherwise? })`. `routes` needs at least one entry. When no route is taken
   and there is no `otherwise`, the path ends without failing.
3. Args are type-checked against the step's `input` schema: a required field
   must be passed, and an unknown one is an error.
4. Conditions are built with the helpers in §4. JavaScript logic on a
   reference compiles to the wrong thing; the build catches most of it, not
   all of it.
5. `r.node(step)` only reaches a node that ran on every path to this point.
6. Every node must be reachable from `start`.
7. Node ids are unique. Using a step twice needs `.as("other-id")`.
8. A pipeline file must use `export default`. A pipeline assigned to a named
   export is not built.
9. **Order: push, then build, then publish.** `push` sends the steps; `build`
   checks the flow against them and writes `<key>.json`; `publish` uploads
   that JSON. A published pipeline that calls a step the server does not have
   is rejected.
10. The scanner skips `push.ts` / `push.mjs` / `push.js`, ignores
    subdirectories, and only reads `.ts` / `.js` files.
11. Use `status: "active"` on steps. `"draft"` steps do not execute.
12. Never edit `<key>.json` by hand. Change the `.ts` and rebuild.
