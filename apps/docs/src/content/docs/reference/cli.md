---
title: CLI Reference
description: Complete reference for all scarn CLI commands and flags
---

## Platform binaries

The `@scarn/cli` npm package ships pre-compiled binaries for:

| Platform              | Binary                  |
| --------------------- | ----------------------- |
| macOS (Apple Silicon) | `scarn-darwin-arm64`    |
| macOS (Intel)         | `scarn-darwin-x64`      |
| Linux x64             | `scarn-linux-x64`       |
| Linux ARM64           | `scarn-linux-arm64`     |
| Windows x64           | `scarn-windows-x64.exe` |

---

## Global flags

These flags apply to every command:

| Flag                | Description                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `--env-file <path>` | Env file to load (default `.env` in the current directory); `.scarn.env` there is loaded too |
| `--verbose`, `-v`   | Show full diagnostic logs alongside the UI                                                   |
| `--help`            | Show help for the current command                                                            |
| `--version`         | Print the CLI version                                                                        |

Neither env file overrides a variable that is already set.

`--base-url <url>` is a per-command flag, accepted by `auth`, `init`, `pipelines design`,
`pipelines push`, `connections`, and `work`. It overrides the API server URL; without it the CLI uses `SCARN_BASE_URL`,
then `https://api.scarn.io`.

---

## `scarn auth`

Manage authentication credentials. Every `auth` subcommand accepts `--base-url <url>`.

### `scarn auth login`

Start a device-flow browser login. Opens your browser; credentials are saved to `~/.scarn/auth.jsonc` on completion.

```bash
scarn auth login
```

### `scarn auth logout`

Remove stored credentials.

```bash
scarn auth logout
```

### `scarn auth status`

Show whether you are currently authenticated.

```bash
scarn auth status
```

### `scarn auth whoami`

Print the email address of the authenticated user.

```bash
scarn auth whoami
```

---

## `scarn init`

Interactive project setup: links this repository to a Scarn project (creating it if needed), connects an AI
provider, starts the background worker, and ends on a link to the project's pipeline builder. It writes no
pipeline and no analysis of the repo.

Project root: the nearest directory at or above the current one that contains `.git`, so it runs from any
subdirectory. `.scarn/` is read and written there.

```bash
scarn init
scarn init --no-worker
```

| Flag               | Description                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--base-url <url>` | Override the API server URL                                                                                                                                                 |
| `--app-url <url>`  | Web app URL for the browser links `init` prints or opens; defaults to `SCARN_APP_URL`, then an explicitly set `--base-url` or `SCARN_BASE_URL`, then `https://app.scarn.io` |
| `--no-ai`          | Skip step 6: don't connect an AI provider                                                                                                                                   |
| `--no-worker`      | Skip step 7: don't start the background worker                                                                                                                              |

Runs in sequence:

1. Resolves the git repository and prints its root and its `origin` remote URL, before anything else.
   - Walks up to the first `.git` entry the way `git rev-parse --show-toplevel` does, so it works from a
     subdirectory or inside a submodule.
   - Any credential embedded in the remote URL is stripped before it is printed.
   - Stops if there is no `.git` at or above the current directory, or no `origin` remote.
   - If an earlier run left a `.scarn/` in the subdirectory you ran from, it points it out so you can
     delete it.
2. Signs you in: runs the device-flow login if you aren't signed in, or if your saved session is no longer
   valid. In a non-interactive terminal it stops and asks you to run `scarn auth login` instead.
3. Selects the project matched by the `origin` remote from step 1. If none matches, it creates one:
   - When the remote is a GitHub repository covered by one of **your own** GitHub App installations, it
     asks to create the project from that repo through the API — no browser — and imports its issues.
   - Otherwise — any other remote, or a GitHub repo none of your installations covers — it asks to create the
     project from the remote URL through the API. Choose where its issues come from later, on the web.
   - If you decline, the API refuses (for example, the name is taken), or the terminal is non-interactive, it
     opens your browser to `/projects/new`, pre-filled with the detected repository, and polls every 3 seconds
     until the project exists. Press **Enter** to check immediately.
   - It gives up after 15 minutes. Finish creating the project in the browser and re-run `scarn init`; it
     finds the new project and carries on from there.
   - In a non-interactive terminal it prints the URL and exits instead.
   - The `/projects/new` page opens on its **Details** step with the repository URL filled in, then asks
     where the project's issues come from (see [Create a project](/scarn/how-to/create-a-project/)). For a
     GitHub repo, pick the GitHub App if it's offered: it keeps syncing issues in as work items. Installing the
     App from that page brings you back to it with your repo still filled in. Bitbucket and other hosts work
     the same way, with their own options.
4. Writes `.scarn/scarn.jsonc` at the repository root with the `project` as `owner/slug` — see
   [Project refs](#project-refs) (you can also add an optional `branchPrefix` — see
   [Work branches](/scarn/guides/workers/#work-branches)). An existing `.scarn/scarn.jsonc` is kept as
   it is. If the project's owner hasn't chosen a username yet, `init` stops and asks you to finish that in the
   web app first.
5. Checks the repository root for a `.devcontainer/devcontainer.json`; a missing one is a **notice, not an
   error** (see [Runtime](/scarn/getting-started/concepts/#runtime)).
6. [Connects an AI provider](#connecting-an-ai-provider) unless `--no-ai`, leading with the AI you already
   have. A key in the environment is used as is. Otherwise Codex goes straight to OpenAI's **Sign in with
   ChatGPT**, Claude Code to an Anthropic API key, and with neither it asks: OpenAI first, Anthropic second.
   The runtime is downloaded only when a login runs. It never fails `init`: cancelling, a login that doesn't
   connect, or a non-interactive terminal prints how to connect later and carries on.
7. Starts the [background worker](/scarn/guides/workers/) for the project, as
   [`scarn work`](#scarn-work-project) does, and prints the machine it runs on (`Worker running on <hostname>`),
   unless `--no-worker`. It starts in a non-interactive terminal too. Without a connected AI provider the
   worker still starts, and `init` warns that it can't run tasks until one is connected. A worker that won't
   start is a warning, not a failure: run `scarn work` to retry.
8. Prints a link to the project's pipeline builder: `→ Open <app-url>/<owner>/<slug>/pipelines/new?welcome=1`.
   `init` no longer launches [`pipelines design`](#scarn-pipelines-design-project); run it yourself to design
   in the terminal.

:::note
Installations made by other members of a GitHub org aren't visible to the
API path in step 3, so a repo covered only by a teammate's installation goes
through the browser instead.
:::

Re-running `init` on an already-configured project is safe: it re-checks the dev container and the provider,
makes sure the worker runs, and prints the builder link again.

---

## Project refs

`work`, `pipelines design`, and `pipelines push` take an optional `[project]`, written
`owner/slug` (e.g. `acme/web-app`) — the same pair as the project's web URL. Without it they read `project`
from `.scarn/scarn.jsonc`. Each command looks the ref up once before doing anything else:

| Failure            | Message                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| Not `owner/slug`   | `"<ref>" is not a valid project. Expected "<owner>/<project-slug>", e.g. "acme/web-app".`              |
| No such project    | `No project <ref>. Check "project" in .scarn/scarn.jsonc — the owner may have renamed their username.` |
| You're not allowed | `You don't have permission to <action> <ref>.` — e.g. `push pipelines to`, `run work for`              |

A renamed username changes the ref, so update `project` in `.scarn/scarn.jsonc` when that happens.

---

## `scarn pipelines`

Manage pipeline and step definitions. All step and pipeline authoring lives inside `.scarn/pipeline-builder/`.

### `scarn pipelines design [project]`

Design pipelines interactively with an AI agent, then push them. This is the recommended way to author
pipelines: it heals every missing precondition itself, then hands your terminal to an OpenCode session whose
agent interviews you about one work item, writes the definitions, typechecks them, and pushes. When the
session ends it offers to run what it built. Re-run it any time; it iterates on what's there.

Project root: the nearest directory at or above the current one that contains `.git`, so it runs from any
subdirectory. `.scarn/` is read and written there.

```bash
scarn pipelines design
scarn pipelines design <owner/slug>
```

| Flag                  | Description                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `--base-url <url>`    | Override the API server URL                                                                          |
| `--work-item-id <id>` | Design around this work item and skip the picker — see [Choosing a work item](#choosing-a-work-item) |
| `--no-studio`         | Don't open the [studio](#the-studio) in your browser                                                 |

#### What happens, in order

After checking for an [interactive terminal](#terminal-requirements), every step below heals itself. Steps
1–3 can prompt, so they all run before the slow, non-interactive steps 4–6.

1. **Sign in** — runs the device-flow login inline when you have no valid session.
2. **Project** — the positional argument, else `.scarn/scarn.jsonc`, else the project matching this repo's
   `origin` remote, written to `.scarn/scarn.jsonc`. It never creates a project — run `scarn init`.
   With no match, or no `origin`, it prompts for an `owner/slug` and uses it for this session only. See
   [Project refs](#project-refs).
3. **Work item** — see [Choosing a work item](#choosing-a-work-item).
4. **Builder directory** — scaffolds `.scarn/pipeline-builder/` at the project root. Errors if no directory
   at or above the current one contains `.git`.
5. **Dependencies** — installs them with the package manager matching the directory's lockfile, else `bun` or
   `npm` from your `PATH`.
6. **Repository tools** — finds the MCP servers and skills your repository defines and starts each server on
   your machine to list its tools, for the designer to offer your steps. A server missing a `requiredEnv`
   variable isn't started; a failure only warns.
7. **Runtime** — downloads Scarn's pinned OpenCode runtime the first time, with progress (see
   [Installation](/scarn/getting-started/installation/#requirements)).
8. **AI provider** — see [Connecting an AI provider](#connecting-an-ai-provider).
9. **Studio** — see [The studio](#the-studio).
10. **TUI** — launches the OpenCode TUI in `.scarn/pipeline-builder/` with an injected `pipeline-designer`
    agent, seeded with the work item. It reads the repository, interviews you goal-first, adapts the
    [default pipeline](/scarn/getting-started/concepts/#default-pipeline) (`bug-pipeline.ts`, already
    scaffolded by the builder-folder check) plus the `default.ts` [project automation](/scarn/guides/automations/) in place, typechecks, then runs
    `scarn pipelines push`, [`build`](#scarn-pipelines-build-file) and
    [`publish`](#scarn-pipelines-publish-file).

When you exit the TUI it runs the [post-push dry run](#dry-runs), then [the run offer](#the-run-offer).

#### Choosing a work item

Every session designs around one real work item. `--work-item-id` loads that item and skips the picker; an id
that doesn't resolve in this project is reported and falls through to the picker. The picker lists the
project's 15 most recent items, plus _Search for a different item_ (re-queries by keyword) and _Paste a
link/id, or describe a new one_. That rung resolves a pasted id or ticket URL to an existing item, and only
creates a new one (platform `scarn`) when nothing matches. With no items yet, it goes straight to that rung.
Cancelling stops the session.

#### Connecting an AI provider

It checks for a credential the provisioned runtime's `opencode auth export --standalone` reports, a leftover
OpenCode v1 `auth.json` entry, or one of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`,
`GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `XAI_API_KEY`, `DEEPSEEK_API_KEY`. Steps
use the same credentials: the worker exports them in memory and injects them into each session's private
OpenCode server. With none, it picks the [login for the AI tool you have](/scarn/getting-started/quickstart/#connect-your-ai-tool)
(or asks), runs `opencode auth login <provider> --method <method> --standalone` for the provisioned runtime
inline, and rechecks. `scarn init` does the same and carries on without one; `design` stops: re-run it, or
export a key such as `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` first. The injected config is layered over
`~/.config/opencode/opencode.json[c]` and omits `model`, so your configured model and provider are used.

#### The studio

After the preflight, just before the TUI takes the terminal, `design` opens the
[pipeline studio](#scarn-pipelines-studio) — a live graph of the definitions as the agent writes them — and
tells the agent it is there. It stays up through the run offer and its worker; if it can't start, `design`
warns and carries on without it. `--no-studio` skips it.

#### Dry runs

|           | Early                                                     | Post-push                                                       |
| --------- | --------------------------------------------------------- | --------------------------------------------------------------- |
| When      | In the session, once the agent has read the repository    | After the TUI exits, before the run offer                       |
| What      | `work --dry-run --global-only`: container + OpenCode only | Container, OpenCode, MCP servers, declared health checks        |
| Scope     | Nothing step-specific — no pipeline is pushed yet         | **Every** step's health checks, one launch per distinct runtime |
| Blocking? | No. Runs in the background; reported near session end     | Yes. A failure means no run offer                               |

A post-push failure can't be fixed in the same session — the agent has already exited — so it is recorded and
surfaces automatically at the start of your next `pipelines design` session, before the interview. See
[declared health checks](/scarn/guides/steps/#health-checks).

#### The run offer

When the session exits cleanly, `design` asks _Run your new pipeline on “&lt;work item title&gt;” now?_. On
yes it queues a run of the first pipeline the project's `default` automation routes to against that work item and
hands it to this machine's [background worker](#scarn-worker), then prints "Queued" and returns.

| Situation                                                                                   | What happens                                                                      |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `default` routes to a pipeline, any devcontainer it needs present, health checks passed     | The confirm appears; accepting queues the run and hands it to the worker          |
| You decline                                                                                 | Prints `scarn work <owner/slug> --work-item-id <id>` and notes nothing is queued  |
| A step runs in your project's devcontainer and `.devcontainer/devcontainer.json` is missing | No offer: prints why, plus that same command                                      |
| No `default` project automation that routes to a pipeline                                   | No offer — the session never got as far as pushing one                            |
| A step's blocking health check fails the dry run                                            | No offer: prints why plus the same command; the next `design` session surfaces it |
| The session did not exit cleanly                                                            | No offer. A non-zero designer exit code still passes through                      |

After declining, start a run from the work item in the dashboard and that command picks it up.

The hand-off starts the worker if it isn't running. If the project isn't on the worker yet, it's added with no
work-item filter; if it is, its settings are left alone, with a warning when its `--work-item-id` filter would
keep the worker from picking up this run. The offer also says where a failed run goes: back to
`scarn pipelines design`, to tell the agent what happened. The worker runs the steps after `design` has
returned, so a failing step or a devcontainer that won't build only shows in `scarn worker status` and
`scarn worker logs`. It keeps the project until you [remove it](#scarn-worker-remove-project), because later
steps queue as earlier ones advance.

#### Edit sessions

When definitions already exist, the agent states a change-size verdict and gets your confirmation before it
edits a file: **tweak** an existing pipeline, add a **route** in `default.ts`, or create a
**new pipeline** — preferred in that order, escalating only when the cheaper change can't express the
difference. A pipeline that would duplicate most of an existing one's steps is a tweak or a route instead.
One confirmed change per session is the norm, not a limit.

#### The devcontainer

With no `.devcontainer/devcontainer.json`, the agent writes one before any pipeline file but never builds it —
see [Runtime](/scarn/getting-started/concepts/#runtime).

#### Permissions

The session is supervised, so shell commands run unattended — the agent needs your own test runner, typecheck,
and linter. `scarn pipelines push` is the exception: it always prompts, because that is when the steps
reach the server. `build` and `publish` run after it without prompting. Reading and searching are unattended repo-wide, but the agent may only _write_ to
`.scarn/pipeline-builder/` and `.devcontainer/`. Every other path — `package.json`, your source, CI config —
asks first. Network access and subagents ask too.

#### Terminal requirements

`design` needs an interactive terminal: it checks for one before anything else and errors out under a pipe, a
redirect, or a CI runner, because the TUI owns the terminal for the session.

### `scarn pipelines init`

Scaffold `.scarn/pipeline-builder/` with a starter `package.json`, `tsconfig.json`, the [default pipeline](/scarn/getting-started/concepts/#default-pipeline) (`bug-pipeline.ts` and its built `bug-pipeline.json`), and a `default.ts` [project automation](/scarn/guides/automations/) that routes every ready work item to it, then edit them by hand. Use `scarn pipelines design` unless you specifically want to author everything yourself.

Project root: the current directory, which must contain `.git`. It does not walk up from a subdirectory.

```bash
scarn pipelines init
cd .scarn/pipeline-builder && npm install   # or bun/pnpm/yarn install
```

The scaffolded `package.json` includes a `typecheck` script (`tsc -p tsconfig.json`), so `npm run typecheck` in that directory validates your definitions before you push. Then, from the repository root, [`build`](#scarn-pipelines-build-file) the pipeline JSON and [`push`](#scarn-pipelines-push-project), which sends the steps and publishes the JSON.

The scaffolded `.gitignore` ignores only `node_modules/`, lockfiles, and `push.ts`. **Your pipeline and step definitions are source code — commit and review them.** Lockfiles are deliberately _not_ committed: `scarn pipelines push` picks its runtime from whichever lockfile it finds in that directory, so committing one would force every teammate onto the same package manager.

### `scarn pipelines studio`

Open a local, read-only, live graph of `.scarn/pipeline-builder/` in your browser. It starts a server on `localhost`, opens your browser to it, and watches the directory until you press **Ctrl+C**. Every time a file in it changes, the graph re-renders: each pipeline's nodes and transitions, a detail panel per node, and the same validation issues `scarn pipelines push` would report, coloured by severity. A file that fails to load is shown as broken without taking down the other pipelines.

```bash
scarn pipelines studio
scarn pipelines studio --port 4400
```

| Flag            | Description                                                  |
| --------------- | ------------------------------------------------------------ |
| `--port <port>` | Port to serve the studio on (defaults to a random free port) |

Project root: the current directory, which must contain `.git` or `.scarn`. It does not walk up from a subdirectory.

Before the server starts it checks:

| Check                      | If missing                                                                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.scarn/pipeline-builder/` | Scaffolds it at the project root, the same starter files as [`pipelines init`](#scarn-pipelines-init)                                                     |
| Dependencies               | **Not** installed for you. It stops and prints the command to run inside that directory (`bun install` / `npm install` / `pnpm install` / `yarn install`) |

:::note
Unlike `pipelines design`, `pipelines studio` does not install the builder's dependencies. Run `pipelines design` once, or install them yourself, before opening the studio on a fresh scaffold.
:::

The studio never contacts the Scarn server and needs no sign-in. It edits nothing: change the definitions in your editor or through `pipelines design`, and the graph follows.

`scarn pipelines design` opens the studio automatically for the length of its session (`--no-studio` to skip), so you only need this command to look at the graph on its own.

### `scarn pipelines push [project]`

Push `.scarn/pipeline-builder/` to the server, in order:

1. Publish every environment defined with `defineEnvironment`: each exported one, and each one a step uses even if it isn't exported. Content identical to the latest version publishes nothing. Two different environments with the same name fail the push.
2. Publish every concurrency group defined with `defineConcurrencyGroup`: each exported one, and each one a step or automation uses even if it isn't exported. A group whose settings already match publishes nothing.
3. Upsert every step definition.
4. Publish every built `<key>.json` pipeline document, as [`publish`](#scarn-pipelines-publish-file) would. A new key creates the pipeline; a document identical to its latest version publishes nothing. Run [`build`](#scarn-pipelines-build-file) first, or push publishes stale JSON.
5. Publish every built automation document (`<key>.automation.json`, or any `.json` with `"kind": "automation"`), work-item automations before project ones, since a project automation can only attach automations that exist. A new automation starts disabled; turn it on with [`scarn automations enable`](#scarn-automations). A document identical to its latest version publishes nothing.

Every file is read and the steps are validated before the first write. Other `.json` files (`package.json`, `tsconfig.json`, any without `nodes` or `"kind": "automation"`) are skipped. Absent files are ignored; they do not clear server configuration, and deleting an automation's source doesn't unpublish it.

A step that names an environment by string (`environment: "frontend"`) must name one defined in the directory or already on the server; otherwise the push fails before uploading anything. Removing an environment's definition doesn't delete it from the server. See [Environments](/scarn/guides/environments/#push-and-versions).

```bash
scarn pipelines push
scarn pipelines push <owner/slug>
```

Each upload prints one line:

```text
Found 1 environment(s), 4 step(s), 1 pipeline document(s) and 0 automation document(s).
✓ environment frontend v3 → published (environments.ts)
✓ pipeline bugs v5 → unchanged (bugs.json)
```

A push that writes a key a [setup](/scarn/guides/setups/) owns takes it over, and says so once, on the push that took it. When it was the setup's last key, the setup has graduated:

```text
triage: now source-controlled (was setup "jira-import")
setup "jira-import" graduated: everything it owned is now in git
```

See [Move a setup into git by hand](/scarn/how-to/move-a-setup-into-git/).

Push also replaces the project's [project connectors](/scarn/reference/connectors/#project-connectors) with every `defineConnector` the builder files define, other than catalog connectors. A connector whose `id` is a catalog connector's fails the push with `CONNECTOR_ID_RESERVED`, one that declares `events` with `CONNECTOR_EVENTS_UNSUPPORTED`, and one that signs in with `Auth.githubApp()` with `PROJECT_CONNECTOR_AUTH_UNSUPPORTED`; only catalog connectors may do either. When something changed, push prints a **Connectors** section:

```text
Connectors
  tracker: new
  warehouse: needs approval: run `scarn connections reconnect warehouse` or open Settings → Connections
  old-api: no longer in code
  connect tracker: run `scarn connections connect tracker`
```

A connector that needs approval fails its runs until someone approves it; see [Approval on change](/scarn/reference/connectors/#approval-on-change).

After the push, the pushed steps' MCP servers are checked against the project's managed connections. A `ref` server's URL is read from the repository's MCP files in your working tree.

- Each connection a step's `auth` names gets one status line.
- A server without `auth` whose URL is a connection's gets a warning that it won't use the connection.
- A server whose `auth` names an existing connection but whose URL isn't that connection's fails the command with `push_connection_url_mismatch`. The push is already published; runs of that step would fail at launch, so fix the URL and push again.

A connection that doesn't exist yet is never an error: you can push before connecting.

| Flag               | Description                 |
| ------------------ | --------------------------- |
| `--base-url <url>` | Override the API server URL |

### `scarn pipelines build [file]`

Compile each `.ts` file in `.scarn/pipeline-builder/` that exports `definePipeline(...)` from `@scarn/sdk/pipelines` to `<key>.json` next to it, and each `defineAutomation(...)` to `<key>.automation.json` (default or named exports; a pipeline and an automation may share a key, as a setup's do), then validate the documents. Errors print the TypeScript location next to the JSON pointer. Steps used through `stepRef` are checked against the project's steps on the server, which needs you to be signed in.

```bash
scarn pipelines build
scarn pipelines build --check
```

| Flag                     | Description                                                        |
| ------------------------ | ------------------------------------------------------------------ |
| `--check`                | Write nothing; fail if any JSON is missing or out of date (for CI) |
| `--project <owner/slug>` | The project whose steps resolve `stepRef` keys                     |
| `--base-url <url>`       | Override the API server URL                                        |

Never edit a built `<key>.json` by hand: change the `.ts` and build again.

The commands below take the project from `--project <owner/slug>` (defaults to `project` in `.scarn/scarn.jsonc`) and accept `--base-url <url>`.

### `scarn pipelines validate <file>`

Check a pipeline JSON document against the project's active step definitions, with the same validator the server runs on publish. Changes nothing.

```bash
scarn pipelines validate .scarn/pipeline-builder/bug-pipeline.json
```

### `scarn pipelines publish <file>`

Publish a pipeline JSON document as the pipeline's next active version. Creates the pipeline if its `key` is new. Publishing content identical to the latest version does nothing. A pipeline runs only once it's published.

```bash
scarn pipelines publish .scarn/pipeline-builder/bug-pipeline.json
```

| Flag            | Description                                                                                |
| --------------- | ------------------------------------------------------------------------------------------ |
| `--name <name>` | Display name when the pipeline is created (defaults to the document's title, then its key) |

### `scarn pipelines activate <key> <version>`

Make an earlier published version of a pipeline the active one, to roll back.

```bash
scarn pipelines activate bug-pipeline 2
```

### `scarn pipelines run <key>`

Queue a run of a pipeline, optionally against a work item. A worker ([`scarn work`](#scarn-work-project)) picks it up. Prints the run id on stdout.

```bash
scarn pipelines run bug-pipeline --work-item-id <work-item-id> --input '{"ticket":"ABC-123"}'
scarn pipelines run nightly-triage --input @input.json
```

| Flag                    | Description                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--input <json\|@file>` | The run's [input](/scarn/guides/pipelines/#input), a JSON object or `@path` to read one. Defaults to `{}`. An input that doesn't fit the pipeline's `inputSchema` fails (`PIPELINE_RUN_INPUT_INVALID`) |
| `--work-item-id <id>`   | The work item to run the pipeline against. Without it, the run has [no work item](/scarn/guides/pipelines/#runs-without-a-work-item)                                                                   |
| `--version <n>`         | Run this published version instead of the active one                                                                                                                                                   |

### `scarn pipelines list`

List the project's pipelines: each one's key, active version (`unpublished` if none), owner and name. The owner is `git`, `setup:<key>` for a [setup](/scarn/guides/setups/) from the Library, or `setup:<key> (custom)` for a custom one.

```bash
scarn pipelines list
scarn pipelines list --json
```

```text
Pipelines (2)
  triage  v3  git  Triage
  jira-import  v1  setup:jira-import
```

| Flag                     | Default | Description                                                  |
| ------------------------ | ------- | ------------------------------------------------------------ |
| `--project <owner/slug>` | config  | The project                                                  |
| `--limit <n>`            | —       | How many pipelines to show                                   |
| `--json`                 | `false` | Print the pipelines as returned by the API, `setup` included |
| `--base-url <url>`       | —       | Override the API server URL                                  |

### `scarn pipelines show <pipeline>`

Show a published pipeline document by key or id: the version and whether it is active, the start route, then every node with its kind, the step definition version it pins, its limits and its edges (routes, `otherwise` and `catch`). It ends with `scarn runs list --pipeline <key>`. `--json` prints the version as stored (`version`, `definition`, `steps`, …) and nothing else on stdout.

```bash
scarn pipelines show bug-pipeline
scarn pipelines show bug-pipeline --version 2 --json
```

| Flag               | Default | Description                                                                  |
| ------------------ | ------- | ---------------------------------------------------------------------------- |
| `--project <ref>`  | config  | The project, as `owner/slug` (defaults to `project` in `.scarn/scarn.jsonc`) |
| `--version <n>`    | active  | Show this published version instead of the active one                        |
| `--json`           | `false` | Print the pipeline version as one JSON document                              |
| `--base-url <url>` | —       | Override the API server URL                                                  |

---

## `scarn mcp`

Pull MCP servers' tools into typed catalogs for [MCP tool steps](/scarn/guides/mcp-tool-steps/).

### `scarn mcp pull [server]`

List a server's tools and write `<server>.lock.json` and the generated `<server>.tools.ts` into `.scarn/pipeline-builder/mcp/`. `[server]` is looked up as a server in your repository's MCP config, then as the `id` of a `defineConnector` in `.scarn/pipeline-builder/`, then as the `id` of a project connector. Pass exactly one of `[server]`, `--handle` and `--all`, or `--check` alone.

```bash
scarn mcp pull notion
scarn mcp pull --handle connectors.ts#notion
scarn mcp pull --all
scarn mcp pull --check
```

| Flag                     | Description                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `--handle <file#export>` | Pull the connector a builder file exports, e.g. `connectors.ts#notion`                             |
| `--all`                  | Re-pull every server that already has a lock                                                       |
| `--check`                | Write nothing; exit non-zero when a locked server's tools differ from its lock (for CI)            |
| `--project <owner/slug>` | For a server authenticated by a project connection (defaults to `project` in `.scarn/scarn.jsonc`) |
| `--base-url <url>`       | Override the API server URL                                                                        |

---

## `scarn connections`

Manage the project's [MCP connections](/scarn/connections/) and sign them in from your terminal. See [Connect from the CLI](/scarn/connections/cli/) for the full walkthrough. Every subcommand takes the project from `--project <owner/slug>`, which defaults to `project` in `.scarn/scarn.jsonc`.

### `scarn connections list`

Print one line per connection: its name, label and status, separated by tabs. The status is "Connected as …" for a working connection, otherwise its state, such as `reconnect required`.

```bash
scarn connections list
```

| Flag                     | Default | Description                 |
| ------------------------ | ------- | --------------------------- |
| `--project <owner/slug>` | config  | The project                 |
| `--base-url <url>`       | —       | Override the API server URL |

### `scarn connections connect <name>`

Sign a connection in through your browser, including an [OAuth 2 HTTP connection](/scarn/connections/http-apis/#oauth-2) saved with `connections http save`. The CLI listens for the sign-in redirect on your machine, and Scarn finishes the sign-in and stores the access; the CLI never sees a token. Needs `secrets:write`.

```bash
scarn connections connect linear
scarn connections connect issues --preset linear
scarn connections connect slack --scope users:read --scope channels:history
```

`<name>` is resolved in this order:

1. The [project connector](/scarn/reference/connectors/#project-connectors) a push stored from your code whose id is `--preset <key>`, or else `<name>`.
2. Otherwise, with `--preset <key>`, the service `<key>`, ignoring your MCP config. The connection is named `<name>`.
3. Otherwise, the project's HTTP connection `<name>`, when it was saved with OAuth settings.
4. Otherwise, a remote server named `<name>` in the repository's MCP config (the files [repository references](/scarn/guides/steps/#referencing-a-server-from-your-repository) read). An entry with no `oauth.clientId` and no scopes whose URL is a listed service's uses that service.
5. Otherwise, the service named `<name>`.

For a server from your MCP config, Scarn checks the server first and the CLI shows its authorization server, endpoint origins, any discovery adjustments, which client signs in and the scopes, then asks `Continue?`. After signing in, it shows the account and granted scopes, and asks `Make this connection available to every step in <owner/slug>?`.

| Flag                       | Default      | Description                                                                                                                               |
| -------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `--preset <key>`           | —            | The service to connect, ignoring the MCP config (defaults to `<name>` when it is one)                                                     |
| `--scope <scope>`          | —            | A scope to ask for, instead of the config's `oauth.scope`; repeat for more. Only for a server from your MCP config; refused for a service |
| `--option <name>=<choice>` | the defaults | One of a service's or project connector's options; repeat for more                                                                        |
| `--yes`, `-y`              | `false`      | Continue and confirm without asking (required when not on a terminal)                                                                     |
| `--no-browser`             | —            | Print the sign-in URL instead of opening a browser                                                                                        |
| `--project <owner/slug>`   | config       | The project                                                                                                                               |
| `--base-url <url>`         | —            | Override the API server URL                                                                                                               |

Scopes are fixed when the connection is created; a later `connect` or `reconnect` asks for the same ones. The CLI waits 5 minutes for the redirect.

### `scarn connections reconnect <name>`

Sign an existing connection in again, with its client and scopes, and confirm it as `connect` does. `<name>` is the connection's name or its project connector's id. The current connection keeps working until you confirm. A connection whose client ID comes from your MCP config can only be reconnected this way.

When the connection needs approval because its connector's definition changed (see [Approval on change](/scarn/reference/connectors/#approval-on-change)), it first prints what the connection was approved for and what connecting again would use: the URL, header templates, field names, scopes and OAuth client, never a value.

```bash
scarn connections reconnect slack
```

| Flag                     | Default | Description                                              |
| ------------------------ | ------- | -------------------------------------------------------- |
| `--yes`, `-y`            | `false` | Confirm without asking (required when not on a terminal) |
| `--no-browser`           | —       | Print the sign-in URL instead of opening a browser       |
| `--project <owner/slug>` | config  | The project                                              |
| `--base-url <url>`       | —       | Override the API server URL                              |

### `scarn connections set-key <connector>`

Connect a service or [project connector](/scarn/reference/connectors/#project-connectors) that signs in with a key, such as Datadog. Each field of the key method reads a project secret by name. Save the secret first in project settings → Secrets: the CLI only names secrets and never takes a value. Saving again replaces the connection's method, options and secrets. A connection signed in with OAuth must be disconnected first.

```bash
scarn connections set-key datadog --method token --field token=DD_ACCESS_TOKEN --option site=datadoghq.eu
```

| Flag                       | Default             | Description                                                                                                                                                                   |
| -------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--method <id>`            | the only key method | The key method, such as `token` or `keys`                                                                                                                                     |
| `--field <field>=<SECRET>` | —                   | The project secret a field reads; repeat for each field                                                                                                                       |
| `--option <name>=<choice>` | the defaults        | One of the service's options, such as `site=datadoghq.eu`                                                                                                                     |
| `--allow-writes`           | keep current        | For a service reached through its HTTP API, such as `healthchecks`: serve its write operations too. New connections are read-only; `--no-allow-writes` turns writes off again |
| `--project <owner/slug>`   | config              | The project                                                                                                                                                                   |
| `--base-url <url>`         | —                   | Override the API server URL                                                                                                                                                   |

### `scarn connections add-key <name>`

Connect an MCP server that isn't in the catalog and signs in with a key. Give its full https URL and one or more header templates; each `{field}` placeholder in a template reads the project secret its `--field` names, filled in on every call. Every placeholder needs a `--field` and every `--field` must be used. The CLI only names secrets and never takes a value. Saving again replaces the URL, headers and secrets. Needs the `settings:write` and `secrets:write` permissions, since it chooses where project secrets are sent.

```bash
scarn connections add-key acme --url https://mcp.acme.example/mcp --header 'Authorization=Bearer {token}' --field token=ACME_TOKEN
```

| Flag                         | Default  | Description                                                                        |
| ---------------------------- | -------- | ---------------------------------------------------------------------------------- |
| `--url <url>`                | required | The MCP server's full https URL                                                    |
| `--header <name>=<template>` | —        | A header and its template, such as `Authorization=Bearer {token}`; repeat for more |
| `--field <field>=<SECRET>`   | —        | The project secret a `{field}` placeholder reads; repeat for each field            |
| `--project <owner/slug>`     | config   | The project                                                                        |
| `--base-url <url>`           | —        | Override the API server URL                                                        |

### `scarn connections overrides`

List the services this machine calls directly with its own key. A service is overridden when the repository's `.scarn/.env` sets every variable of one of its key methods (such as `DD_ACCESS_TOKEN` for Datadog); its steps then call the service directly and skip the project's connection. For each one it prints the method, the variables it reads, and each option's choice and where it came from: `.scarn/.env` (such as `DD_SITE`), the project's connection, or the default. When signed in, it also says how many of the project's machines use their own key for the service. It never prints a key.

```bash
scarn connections overrides
```

```text
datadog (Datadog): method token, reads DD_ACCESS_TOKEN
  site: datadoghq.eu (from DD_SITE)
  2 machines in this project use their own key for datadog.
```

| Flag                     | Default | Description                 |
| ------------------------ | ------- | --------------------------- |
| `--project <owner/slug>` | config  | The project                 |
| `--base-url <url>`       | —       | Override the API server URL |

### `scarn connections http save <name>`

Save an HTTP connection: a plain HTTP API that runs call through the relay as MCP tools. `--file` is a JSON file shaped like the API body: `label`, `baseUrl` (public https), `operations` (each served as a tool), `requestTool` (offer the generic `http_request` tool, default `false`), `readOnly` (serve only operations that don't change data, default `true`), `headers` and/or `query` templates whose `{field}` placeholders each read the project secret `fields` names (`{ "token": { "project": "ACME_TOKEN" } }`), or instead of a key, `oauth` settings (authorize and token URLs, optional revocation URL, scopes, extra authorize parameters, and the client ID with the project secret holding the client secret; see [OAuth 2](/scarn/connections/http-apis/#oauth-2)). The file is checked before anything is sent and never holds a value. It prints advice that doesn't block saving (short descriptions, more than 40 operations), a note when the key goes in the URL where the provider may log it, and a catalog connector for the same API if there is one. For an OAuth 2 connection it refuses a client ID still set to `YOUR_CLIENT_ID`, prints the OAuth settings, the redirect URIs the provider must allow (`<Scarn URL>/api/oauth/mcp/callback` for the web app, `http://127.0.0.1/callback` on any port for the CLI) and says to sign in next with [`connections connect <name>`](#scarn-connections-connect-name); the connection serves nothing until then. Saving again replaces it. Needs the `settings:write` and `secrets:write` permissions.

```bash
scarn connections http save acme --file acme.http.json
```

| Flag                     | Default  | Description                                                    |
| ------------------------ | -------- | -------------------------------------------------------------- |
| `--file <path>`          | required | The connection's JSON definition                               |
| `--allow-writes`         | `false`  | Serve operations that change data too (sets `readOnly: false`) |
| `--json`                 | `false`  | Print the saved connection as JSON                             |
| `--project <owner/slug>` | config   | The project                                                    |
| `--base-url <url>`       | —        | Override the API server URL                                    |

### `scarn connections http test <name> <tool>`

Call one tool of an HTTP connection outside any run, exactly as a run's call goes through the relay (read-only check, key redacted, data labelled untrusted), and print its result. Exits with `connection_tool_error` when the tool returns an error. Needs the `executions:write` permission.

```bash
scarn connections http test acme get_invoice --input '{"invoiceId":"in_1"}'
```

| Flag                     | Default | Description                           |
| ------------------------ | ------- | ------------------------------------- |
| `--input <json>`         | `{}`    | The tool's arguments as a JSON object |
| `--json`                 | `false` | Print the tool result as JSON         |
| `--project <owner/slug>` | config  | The project                           |
| `--base-url <url>`       | —       | Override the API server URL           |

### `scarn connections http import-openapi <spec>`

Turn an OpenAPI 3.0 or 3.1 spec (a file or an https URL, JSON or YAML) into a connection file for [`connections http save`](#scarn-connections-http-save-name). Each operation's tool name is its `operationId` in snake_case. The file is read-only, has `requestTool: false`, and fills in the first usable sign-in suggestion from the spec's `securitySchemes`, reading the placeholder project secret `<NAME>_API_KEY`. When the spec has no usable key but has an OAuth 2 `authorizationCode` flow (or with `--auth oauth`), the file signs in with OAuth 2 instead: the flow's URLs and scopes, client ID `YOUR_CLIENT_ID` to replace, and client secret project secret `<NAME>_CLIENT_SECRET`; the output then says how to register the client, the redirect URIs to allow, and to sign in with `connections connect` after saving. It prints how many operations it imported, warnings (such as short descriptions), what it left out (non-JSON bodies, cookie and credential parameters, callbacks, remote `$ref`s, other servers), the sign-in suggestions and the `save` command to run next. A spec with more than 40 operations needs `--tag` or `--operation`; without one it lists operations by tag and exits with `connection_definition_invalid`, writing nothing. Swagger 2.0 specs must be converted first. Nothing is sent to Scarn. See [Import from OpenAPI](/scarn/connections/http-apis/#import-from-openapi).

```bash
scarn connections http import-openapi openapi.yaml --name acme --tag billing --tag invoices
```

| Flag                      | Default            | Description                                                                                  |
| ------------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| `--name <name>`           | required           | The connection's name; sets the default file name and the secret's name                      |
| `--tag <tag>`             | —                  | Import only operations with this tag (repeatable; `(untagged)` for none)                     |
| `--operation <id>`        | —                  | Import only this `operationId` or tool name (repeatable)                                     |
| `--server <index \| url>` | first https server | The base URL: an index into the spec's `servers`, or a URL                                   |
| `--out <file>`            | `<name>.http.json` | Where to write the connection file                                                           |
| `--auth <key \| oauth>`   | key, else OAuth 2  | Which sign-in to fill in; `oauth` fails when the spec has no OAuth 2 authorization code flow |
| `--json`                  | `false`            | Print the import result (operations, dropped items, auth hints) as JSON                      |

---

## `scarn automations`

List the project's automations and their schedules, turn project automations on and off, run a schedule now, and attach work-item automations to work items. Automations are published by [`scarn pipelines push`](#scarn-pipelines-push-project). Every subcommand accepts `--base-url <url>`; `list`, `enable`, `disable` and `run` take the project from `--project <owner/slug>` (defaults to `project` in `.scarn/scarn.jsonc`), and so do `attach` and `detach` when given a ticket URL.

### `scarn automations list`

List the project's automations: each one's key, state (`enabled`, `disabled`, or `work-item` for a work-item automation), latest published version, owner and title. The owner is `git`, `setup:<key>` for a [setup](/scarn/guides/setups/) from the Library, or `setup:<key> (custom)` for a custom one; `--json` includes it as `setup` (`null` for git). Under a project automation, each [schedule](/scarn/guides/automations/#schedules) shows its rule key, cron and timezone, and next run (`disabled` while the automation is off), then when it last fired, its last Task's status and id, its failures in a row, its last skip with the number of skips since it last fired, and its last error.

```bash
scarn automations list
scarn automations list --json
```

| Flag                     | Default | Description                                                    |
| ------------------------ | ------- | -------------------------------------------------------------- |
| `--project <owner/slug>` | config  | The project                                                    |
| `--limit <n>`            | —       | How many automations to show                                   |
| `--json`                 | `false` | Print the automations, with their schedules, as one JSON array |
| `--base-url <url>`       | —       | Override the API server URL                                    |

### `scarn automations enable <key>` / `disable <key>`

Turn a project automation on or off. A work-item automation can't be enabled; attach it to a work item instead.

```bash
scarn automations enable attach-wayfinder
scarn automations disable attach-wayfinder
```

### `scarn automations run <key> <ruleKey>`

Run a project automation's schedule rule once, now, to test it. It goes through the same concurrency check as a scheduled run and works while the automation is disabled; the schedule's next run doesn't move. Prints the Task it started, or says the rule routed to `skip`. Needs `executions:write` on the project. When a run of the schedule is still open, the command fails with `automation_schedule_busy` and names the Tasks holding it.

```bash
scarn automations run nightly-triage sweep
```

### `scarn automations attach <workItem> <key>` / `detach <workItem> <key>`

Attach a work-item automation to a work item, or detach it. `<workItem>` is the work item's id, or its ticket URL; a URL is looked up in the project from `--project`.

```bash
scarn automations attach 0196a000-0000-7000-8000-0000000000aa wayfinder
scarn automations detach https://github.com/acme/app/issues/7 wayfinder
```

---

## Debugging

The commands from here to `scarn work-items` let you follow a problem from a work item to the line of log that explains it, from a terminal or from an agent's shell. A typical path:

```bash
scarn runs list --work-item acme/app#7 --status failed
scarn runs thread 0196a000-0000-7000-8000-0000000000bb --step investigate
scarn tasks view 0196a000-0000-7000-8000-0000000000c1
scarn logs 0196a000-0000-7000-8000-0000000000e1 --grep "error|failed"
scarn artifacts list 0196a000-0000-7000-8000-0000000000e1
scarn runs message 0196a000-0000-7000-8000-0000000000bb --step investigate --body "Check the retry logic first."
```

- Text output ends with `→ scarn …` lines: the next command to run, with its ids filled in.
- `--json` on any read prints exactly one JSON document on stdout and nothing else.
- `rerun`, `route` and `cancel` need `--yes` when there is no terminal to confirm in; otherwise they fail with `confirmation_required`.
- A failed action is classified as `action_not_found`, `action_forbidden`, `action_conflict`, `action_rejected` or `action_failed` — see [Failure codes](#failure-codes).

---

## `scarn runs`

List pipeline runs, read one or its steps' message threads, and rerun, message, reroute, answer or cancel them. Every subcommand prints text by default and ends with the next command to run; `--json` prints the API response as one JSON document and nothing else on stdout.

The actions (`rerun`, `message`, `route`, `answer`, `cancel`) are explicit verbs, never flags on a read. Each prints what it did, with the resulting ids, and the read command to follow up with. `rerun`, `route` and `cancel` ask for confirmation on a terminal and need `--yes` when there is none (they fail with `confirmation_required` otherwise); `message` and `answer` don't ask.

### `scarn runs list`

List the project's pipeline runs, newest first. Each entry shows a status glyph, the short and full id, the pipeline key, the work item, the steps the run is at, and its timing and error. The list ends with `scarn runs thread` for the newest run, at its first open step.

```bash
scarn runs list
scarn runs list --work-item acme/app#7 --status failed
scarn runs list --pipeline ship-it --limit 10 --json
```

| Flag                   | Default | Description                                                                  |
| ---------------------- | ------- | ---------------------------------------------------------------------------- |
| `--project <ref>`      | config  | The project, as `owner/slug` (defaults to `project` in `.scarn/scarn.jsonc`) |
| `--work-item <ref>`    | —       | Only this work item's runs: its id, tracker URL, or platform key             |
| `--pipeline <key\|id>` | —       | Only runs of this pipeline                                                   |
| `--status <status>`    | —       | `queued`, `running`, `waiting`, `succeeded`, `failed` or `cancelled`         |
| `--limit <n>`          | `25`    | How many runs to show, at most `100`                                         |
| `--json`               | `false` | Print the API page (`items`, `pagination`)                                   |
| `--base-url <url>`     | —       | Override the API server URL                                                  |

### `scarn runs get <runId>`

Show one pipeline run: its pipeline key, status (and the end node it finished at), work item, created/started/completed times, its error when it failed, its input, and its output, the args of the succeed node it ended at (`none` unless it succeeded at one). Ends with `scarn runs thread` for the run's latest step.

```bash
scarn runs get 0196a000-0000-7000-8000-0000000000bb
scarn runs get 0196a000-0000-7000-8000-0000000000bb --json
```

| Flag               | Default | Description                                  |
| ------------------ | ------- | -------------------------------------------- |
| `--json`           | `false` | Print the API run, visits and lanes included |
| `--base-url <url>` | —       | Override the API server URL                  |

### `scarn runs thread <runId>`

Show the messages sent to a step's Task runs, oldest Task run first, with each one's status and whether it restored the previous Task run's session. Each visit to a step is an attempt, numbered from 1 oldest first; without `--attempt` the latest current visit is shown.

```bash
scarn runs thread 0196a000-0000-7000-8000-0000000000bb --step investigate
scarn runs thread 0196a000-0000-7000-8000-0000000000bb --step investigate --attempt 1 --json
```

| Flag               | Default | Description                                        |
| ------------------ | ------- | -------------------------------------------------- |
| `--step <key>`     | —       | Required. The step whose thread to show            |
| `--attempt <n>`    | latest  | Which visit to the step, `1` for the first         |
| `--json`           | `false` | Print the API thread (`visitId`, `nodeId`, `runs`) |
| `--base-url <url>` | —       | Override the API server URL                        |

### `scarn runs rerun <runId>`

Rerun a step of a pipeline run, starting the run's next [run attempt](/scarn/guides/pipelines/#reruns). The run must have finished or been cancelled; cancel one that's still going with [`scarn runs cancel`](#scarn-runs-cancel-runid) first. In a cancelled run, only a step outside its lanes can be rerun.

`--step` picks the step (and `--attempt` the visit to it, defaulting to the latest current one). `--failed` picks the run's failed step. It reruns only one: when several step visits failed, it reruns nothing and lists the `--step` command for each. Rerunning a visit supersedes every visit downstream of it. The confirmation names the visit and the run attempt it starts. Prints the run attempt and the new visit, and ends with `scarn runs thread` for the step.

```bash
scarn runs rerun 0196a000-0000-7000-8000-0000000000bb --step investigate
scarn runs rerun 0196a000-0000-7000-8000-0000000000bb --failed --yes
```

| Flag               | Default | Description                                                |
| ------------------ | ------- | ---------------------------------------------------------- |
| `--step <key>`     | —       | The step to rerun (exactly one of `--step` and `--failed`) |
| `--attempt <n>`    | latest  | With `--step`: which visit to rerun, `1` for the first     |
| `--failed`         | `false` | Rerun the run's failed step, when only one failed          |
| `--yes`, `-y`      | `false` | Skip the confirmation (required when not on a terminal)    |
| `--json`           | `false` | Print the pipeline run as returned by the rerun            |
| `--base-url <url>` | —       | Override the API server URL                                |

### `scarn runs message <runId>`

Send a message to a step. The step's visit reruns with a new Task that carries the message, starting the run's next [run attempt](/scarn/guides/pipelines/#reruns); code steps don't accept messages. As with `scarn runs rerun`, the run must have finished or been cancelled, and in a cancelled run only a step outside its lanes can be messaged. Doesn't ask for confirmation. Prints the message id and ends with `scarn runs thread`.

```bash
scarn runs message 0196a000-0000-7000-8000-0000000000bb --step investigate --body "Check the retry logic first."
scarn runs message 0196a000-0000-7000-8000-0000000000bb --step investigate --body @feedback.md
git diff | scarn runs message 0196a000-0000-7000-8000-0000000000bb --step review --body -
```

| Flag                      | Default | Description                                                  |
| ------------------------- | ------- | ------------------------------------------------------------ |
| `--step <key>`            | —       | Required. The step to message                                |
| `--attempt <n>`           | latest  | Which visit to the step, `1` for the first                   |
| `--body <text\|@file\|->` | —       | Required. The message, `@path` to read a file, `-` for stdin |
| `--json`                  | `false` | Print the API response (`message`, `updatedAt`)              |
| `--base-url <url>`        | —       | Override the API server URL                                  |

### `scarn runs route <runId>`

Show or overrule the routes a step took. Without a choice, it lists the routes the step's visit took, why (each `when` it checked, with the value it saw), and every route of the step's node with its label, target and whether it's overridable.

With a choice and a `--reason`, it overrules the routes of a succeeded step visit, starting the run's next [run attempt](/scarn/guides/pipelines/#reruns). The run must have succeeded or failed; a cancelled run can't be overruled. The visit keeps its result; only the routes taken change, and only routes the pipeline marks `overridable` can be turned on or off. The flags depend on the node's `next.match`:

- **`match: "first"`:** pick the one route to take with `--to <node>`, `--label <label>` or `--otherwise`.
- **`match: "all"`:** change the set with `--add` and `--remove` (each a label or target node, repeatable). The CLI builds the full set from the routes taken, keeps the routes without a `when`, and works out `otherwise`.

The wrong flags for the node's mode fail with `invalid_usage`, naming the right ones. Before applying, it previews the overrule and asks with the summary: the nodes it starts, the visits superseded, the Tasks cancelled, the lanes started and cancelled and the merges that run again (`match: "all"`), and whether the run reopens. When a route's args resolve to nothing, it fails, lists the missing args, and prints the command to run again with `--accept-missing`. When a route isn't overridable, it names the route and points to `scarn runs rerun`. Ends with `scarn runs thread` for each route's target.

```bash
scarn runs route 0196a000-0000-7000-8000-0000000000bb --step review
scarn runs route 0196a000-0000-7000-8000-0000000000bb --step review --to fix --reason "The diff does break the API"
scarn runs route 0196a000-0000-7000-8000-0000000000bb --step triage --add docs --remove lint --reason @why.md --yes
```

| Flag                        | Default | Description                                                              |
| --------------------------- | ------- | ------------------------------------------------------------------------ |
| `--step <key>`              | —       | Required. The step whose routes to show or overrule                      |
| `--attempt <n>`             | latest  | Which visit to the step, `1` for the first                               |
| `--to <node>`               | —       | `match: "first"`: take the route to this node                            |
| `--label <label>`           | —       | `match: "first"`: take the route with this label                         |
| `--otherwise`               | `false` | `match: "first"`: take the `otherwise` route                             |
| `--add <label\|node>`       | —       | `match: "all"`: also take this route; repeatable                         |
| `--remove <label\|node>`    | —       | `match: "all"`: stop taking this route; repeatable                       |
| `--reason <text\|@file\|->` | —       | Required to overrule. Why, `@path` to read a file, `-` for stdin         |
| `--accept-missing`          | `false` | Start the routes even when some args resolve to nothing (not code steps) |
| `--yes`, `-y`               | `false` | Skip the confirmation (required when not on a terminal)                  |
| `--json`                    | `false` | Print the visit's `routing` when listing, else the pipeline run          |
| `--base-url <url>`          | —       | Override the API server URL                                              |

### `scarn runs answer <runId> <questionId>`

Answer a pipeline run's open question; the wait asking it resumes. Works on runs with or without a work item. The answer is stored on the question, and on a run with a work item it is also saved as a reply under the question's comment (as [`scarn work-items answer`](#scarn-work-items-answer-ref-questionid) does). A question on a run without a work item needs `executions:write`. `scarn inbox` shows the question ids. Doesn't ask for confirmation.

```bash
scarn runs answer 0196a000-0000-7000-8000-0000000000bb 0196a000-0000-7000-8000-0000000000f1 --body "Use Postgres."
```

| Flag                      | Default | Description                                                                 |
| ------------------------- | ------- | --------------------------------------------------------------------------- |
| `--body <text\|@file\|->` | —       | Required. The answer, `@path` to read a file, `-` for stdin                 |
| `--json`                  | `false` | Print the answer (`questionId`, `pipelineExecutionId`, `body`, `commentId`) |
| `--base-url <url>`        | —       | Override the API server URL                                                 |

### `scarn runs cancel <runId>`

Cancel a pipeline run and its open Tasks, after confirming. Ends with `scarn runs list --work-item` for the run's work item.

```bash
scarn runs cancel 0196a000-0000-7000-8000-0000000000bb --yes
```

| Flag               | Default | Description                                             |
| ------------------ | ------- | ------------------------------------------------------- |
| `--yes`, `-y`      | `false` | Skip the confirmation (required when not on a terminal) |
| `--json`           | `false` | Print the cancelled pipeline run                        |
| `--base-url <url>` | —       | Override the API server URL                             |

---

## `scarn inbox`

Show what waits on you in a project: the inbox counts, then open questions and decisions on pipeline runs, Tasks waiting on you, failed Tasks you started, work items with comment drafts to approve, ready work items never given a Task, and the latest notifications. Each entry ends with its next command: a question with `scarn work-items view` and `scarn work-items answer` (or `scarn runs answer` when its run has no work item), a decision with `scarn runs list --work-item`, a Task with `scarn runs thread` or `scarn tasks view`, and a draft with `scarn work-items comments <ref> --drafts`. A list that fails to load shows one `(unavailable: <reason>)` line instead of failing the command.

```bash
scarn inbox
scarn inbox --project acme/app --json
```

| Flag               | Default | Description                                                                                               |
| ------------------ | ------- | --------------------------------------------------------------------------------------------------------- |
| `--project <ref>`  | config  | The project, as `owner/slug` (defaults to `project` in `.scarn/scarn.jsonc`)                              |
| `--limit <n>`      | `20`    | How many Tasks and draft work items to list, at most `100`                                                |
| `--json`           | `false` | Print `summary`, `waits`, `tasksWaitingOnMe`, `failedTasks`, `drafts` and `notifications` as one document |
| `--base-url <url>` | —       | Override the API server URL                                                                               |

---

## `scarn tasks`

List Tasks, read one with its runs, retry or cancel one, and answer an agent's request for more access. Every subcommand prints text by default and ends with the next command to run; `cancel` asks for confirmation on a terminal and needs `--yes` when there is none; `--json` prints one JSON document and nothing else on stdout.

### `scarn tasks list`

List the project's Tasks, newest first. Each entry shows a status glyph, the short and full id, the kind, where its instructions came from, the work item, the latest run's turn and attempt and its duration, the pipeline run and step that created it, and its latest error, message or log line. The list ends with `scarn tasks view` for the newest Task.

```bash
scarn tasks list
scarn tasks list --work-item acme/app#7 --status failed --status waiting_for_person
scarn tasks list --kind code --limit 10 --json
```

| Flag                | Default | Description                                                                                                                                           |
| ------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--project <ref>`   | config  | The project, as `owner/slug` (defaults to `project` in `.scarn/scarn.jsonc`)                                                                          |
| `--work-item <ref>` | —       | Only this work item's Tasks: its id, tracker URL, or platform key                                                                                     |
| `--status <status>` | —       | Repeat for several: `waiting_for_concurrency_slot`, `waiting_for_work`, `queued`, `running`, `waiting_for_person`, `succeeded`, `failed`, `cancelled` |
| `--kind <kind>`     | —       | `agent` or `code`                                                                                                                                     |
| `--limit <n>`       | `25`    | How many Tasks to show, at most `200`                                                                                                                 |
| `--json`            | `false` | Print the API page (`tasks`, `nextCursor`, `counts`)                                                                                                  |
| `--base-url <url>`  | —       | Override the API server URL                                                                                                                           |

### `scarn tasks view <taskId>`

Show a Task: where its instructions came from (step definition key and version, or the prompt), its input, its config, its result or error, its runs oldest first with each one's reason (`initial`, `retry` or `continuation`), the earlier Tasks of the same step, followed back through `previousTaskId`, and its access: every work item grant it holds, one sentence each, and the agent's pending request for more, if any, with its reason. It ends with `scarn logs` and `scarn task-runs view` for the latest run, `scarn runs thread` when a pipeline run created the Task, and `scarn tasks access` while a request is pending.

```bash
scarn tasks view 0196a000-0000-7000-8000-0000000000c1
scarn tasks view 0196a000-0000-7000-8000-0000000000c1 --json
```

| Flag               | Default | Description                                                               |
| ------------------ | ------- | ------------------------------------------------------------------------- |
| `--json`           | `false` | Print `{ task, runs, previousTasks, previousTasksCutOff, grantRequests }` |
| `--base-url <url>` | —       | Override the API server URL                                               |

### `scarn tasks retry <taskId>`

Retry a failed or cancelled standalone Task in place. Doesn't ask for confirmation. It sends the id of the Task's latest run, so a retry that races another one fails with `action_conflict` instead of starting twice. A Task a pipeline step owns can't be retried this way: the error names the `scarn runs rerun` command to use instead. Prints the new Task run and ends with `scarn tasks view` and `scarn logs --follow` for it.

```bash
scarn tasks retry 0196a000-0000-7000-8000-0000000000c1
```

| Flag               | Default | Description                   |
| ------------------ | ------- | ----------------------------- |
| `--json`           | `false` | Print `{ taskId, taskRunId }` |
| `--base-url <url>` | —       | Override the API server URL   |

### `scarn tasks cancel <taskId>`

Cancel an agent Task, after confirming. Cancelling a Task a pipeline step owns cancels its whole pipeline run, and the confirmation says so. Ends with `scarn tasks view`.

```bash
scarn tasks cancel 0196a000-0000-7000-8000-0000000000c1 --yes
```

| Flag               | Default | Description                                             |
| ------------------ | ------- | ------------------------------------------------------- |
| `--yes`, `-y`      | `false` | Skip the confirmation (required when not on a terminal) |
| `--json`           | `false` | Print `{ taskId }`                                      |
| `--base-url <url>` | —       | Override the API server URL                             |

### `scarn tasks access <taskId>`

Answer the agent's pending request for more access, and resume the Task. `--approve` approves every requested grant as requested; `--only` picks grants by `action:scope` (as `scarn tasks view` lists them) and `--labels` keeps only some of the labels the picked grants ask for. `--deny` grants nothing. Either way the agent is told the decision and your note when it resumes; see [Let an agent ask for access](/scarn/how-to/let-an-agent-ask-for-access/). Doesn't ask for confirmation. Ends with `scarn tasks view`.

```bash
scarn tasks access 0196a000-0000-7000-8000-0000000000c1 --approve
scarn tasks access 0196a000-0000-7000-8000-0000000000c1 --approve --only create:children --labels bug --note "Bugs only."
scarn tasks access 0196a000-0000-7000-8000-0000000000c1 --deny --note "Ask in the comments instead."
```

A selector or label the request doesn't ask for fails with `action_rejected` before anything is sent. With no pending request (already decided, or closed by a reply), it fails with `action_conflict`; without `executions:write`, or `work-items:write` to approve a grant that changes work items, with `action_forbidden`.

| Flag                    | Default | Description                                                                    |
| ----------------------- | ------- | ------------------------------------------------------------------------------ |
| `--approve`             | `false` | Approve the requested grants (exactly one of `--approve` and `--deny`)         |
| `--deny`                | `false` | Deny the request; nothing is granted                                           |
| `--only <action:scope>` | all     | With `--approve`: approve only this requested grant; repeatable                |
| `--labels <label>`      | all     | With `--approve`: keep only these of the labels the grants ask for; repeatable |
| `--note <text>`         | —       | A note for the agent                                                           |
| `--json`                | `false` | Print `{ taskId, grantRequestId, requested, approved }`                        |
| `--base-url <url>`      | —       | Override the API server URL                                                    |

---

## `scarn task-runs`

Read a Task run.

### `scarn task-runs view <taskRunId>`

Show a Task run: its status and reason, the worker that claimed it with its last heartbeat and lease expiry, its timings and deadline, its branches, its result or error, and the artifacts it recorded. It ends with `scarn logs` and `scarn artifacts list` for the run, and `scarn tasks view` for its Task.

```bash
scarn task-runs view 0196a000-0000-7000-8000-0000000000e1
scarn task-runs view 0196a000-0000-7000-8000-0000000000e1 --json
```

| Flag               | Default | Description                 |
| ------------------ | ------- | --------------------------- |
| `--json`           | `false` | Print `{ run, artifacts }`  |
| `--base-url <url>` | —       | Override the API server URL |

---

## `scarn logs`

### `scarn logs <id>`

Show a Task run's log: the worker, AI server and conversation streams, rendered as text. Pass a Task run id, or a Task id for its latest run. A finished run's log comes from its archive; a running one's from the live feed.

The full log is always saved to `~/.scarn/task-logs/<taskRunId>-<stream|all>.log`. Without a filter, stdout shows the last ~20,000 characters and the saved path. `--grep`, `--tail` and `--since-line` select lines instead and print each one with its line number in the saved file. The output ends with `scarn artifacts list` and `scarn task-runs view` for the run.

```bash
scarn logs 0196a000-0000-7000-8000-0000000000e1
scarn logs 0196a000-0000-7000-8000-0000000000c1 --turn 1 --stream conversation
scarn logs 0196a000-0000-7000-8000-0000000000e1 --grep "error|failed" --tail 20
scarn logs 0196a000-0000-7000-8000-0000000000e1 --since-line 400 --json
scarn logs 0196a000-0000-7000-8000-0000000000e1 --follow
```

| Flag                | Default | Description                                                                                                                                      |
| ------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--turn <n>`        | latest  | With a Task id: show the latest attempt of turn `n`                                                                                              |
| `--attempt <n>`     | latest  | With `--turn`: show attempt `n` of that turn                                                                                                     |
| `--stream <stream>` | all     | Only `worker`, `ai-server` or `conversation`                                                                                                     |
| `--grep <regex>`    | —       | Only lines matching the regular expression                                                                                                       |
| `--tail <n>`        | —       | Only the last `n` lines (after `--since-line` and `--grep`)                                                                                      |
| `--since-line <n>`  | —       | Only lines after line `n` of the saved log                                                                                                       |
| `--follow`          | `false` | Keep printing new lines every 2 seconds until the run finishes and its log is archived. Not with `--json`, `--grep` or `--tail`                  |
| `--json`            | `false` | Print `{ taskRunId, taskId, turn, attempt, status, source, stream, savedTo, saveError, totalLines, lines }`, where each line is `{ line, text }` |
| `--base-url <url>`  | —       | Override the API server URL                                                                                                                      |

---

## `scarn artifacts`

The files a Task run recorded: screenshots, Playwright traces, videos and other outputs.

### `scarn artifacts list <taskRunId>`

List a Task run's artifacts with their id, path, kind, content type, size and time. `--failures` adds the uploads that failed, with their error. The list ends with `scarn artifacts download` for the first artifact.

```bash
scarn artifacts list 0196a000-0000-7000-8000-0000000000e1
scarn artifacts list 0196a000-0000-7000-8000-0000000000e1 --failures --json
```

| Flag               | Default | Description                                 |
| ------------------ | ------- | ------------------------------------------- |
| `--failures`       | `false` | Also list the artifacts whose upload failed |
| `--json`           | `false` | Print `{ taskRunId, artifacts, failures? }` |
| `--base-url <url>` | —       | Override the API server URL                 |

### `scarn artifacts download <taskRunId> <artifact>`

Download an artifact. `<artifact>` is its id, its path, or its file name when only one artifact has that name. The file is saved to `--out`, or `./<file name>` by default, and the command prints the saved path. An existing file is never overwritten.

```bash
scarn artifacts download 0196a000-0000-7000-8000-0000000000e1 0196a000-0000-7000-8000-0000000000f1
scarn artifacts download 0196a000-0000-7000-8000-0000000000e1 shots/home.png --out /tmp/home.png
```

| Flag               | Default         | Description                 |
| ------------------ | --------------- | --------------------------- |
| `--out <path>`     | `./<file name>` | Where to save the file      |
| `--base-url <url>` | —               | Override the API server URL |

---

## `scarn work-items`

Read work items, their comments and their activity, comment on them, and answer the questions pipeline runs ask on them. `comment` and `answer` don't ask for confirmation. Every subcommand prints text by default and ends with the next command to run. `--json` prints the API response as one JSON document and nothing else on stdout. Every subcommand accepts `--project <owner/slug>` (defaults to `project` in `.scarn/scarn.jsonc`) and `--base-url <url>`.

`<ref>` names a work item by its id, its tracker URL, or its platform key (`owner/repo#123` for GitHub, `PROJ-123` for Jira). An id needs no project; a URL or key is looked up in the project.

### `scarn work-items list`

List the project's work items, most recently updated first. Each entry shows the latest run's status, the short and full id, the platform key, the title, the state, the assignee and the labels.

```bash
scarn work-items list
scarn work-items list --status failed --label bug --label flaky
scarn work-items list --assignee me --updated-after 7d --json
```

| Flag                     | Default | Description                                                                |
| ------------------------ | ------- | -------------------------------------------------------------------------- |
| `--status <status>`      | —       | Latest run status: `active`, `waiting`, `succeeded`, `failed`, `cancelled` |
| `--label <label>`        | —       | Only items carrying this label. Repeat to require several                  |
| `--platform <platform>`  | —       | Tracker platform: `github`, `jira`, `linear`, `scarn`, …                   |
| `--assignee <who>`       | —       | `me`, `none`, or a user id                                                 |
| `--updated-after <when>` | —       | Updated within `<N>h` or `<N>d`, or since `YYYY-MM-DD`                     |
| `--search <text>`        | —       | Search titles, descriptions and keys                                       |
| `--limit <n>`            | `25`    | How many items to show, up to 100                                          |
| `--json`                 | `false` | Print the API's `{ items, pagination }` body                               |

### `scarn work-items view <ref>`

Show one work item: its fields, state, labels, parent and description, then its blocks, children, open questions, and its latest 5 pipeline runs and Tasks. These sections are fetched in parallel. A section that fails to load prints `(unavailable: <reason>)` and the rest still render.

```bash
scarn work-items view acme/app#7
scarn work-items view https://github.com/acme/app/issues/7
scarn work-items view 0196a000-0000-7000-8000-0000000000aa --json
```

| Flag     | Default | Description                                                                                                                                                                     |
| -------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--json` | `false` | Print `workItem`, plus `blocks`, `children`, `questions`, `runs` and `tasks`. Each section is `{ "status": "loaded", "data": … }` or `{ "status": "unavailable", "reason": … }` |

### `scarn work-items comments <ref>`

Show a work item's comments, oldest first, with each author, timestamp and id. `--drafts` shows the agent-written comments that are waiting for someone to approve them instead.

```bash
scarn work-items comments acme/app#7
scarn work-items comments acme/app#7 --drafts
```

| Flag          | Default | Description                                     |
| ------------- | ------- | ----------------------------------------------- |
| `--drafts`    | `false` | Show pending comment drafts instead of comments |
| `--limit <n>` | `50`    | Show only the latest `n`                        |
| `--json`      | `false` | Print the (limited) array from the API          |

### `scarn work-items activity <ref>`

Show a work item's activity log, oldest first: one line per entry with its timestamp, kind and message.

```bash
scarn work-items activity acme/app#7 --limit 20
```

| Flag          | Default | Description                            |
| ------------- | ------- | -------------------------------------- |
| `--limit <n>` | `50`    | Show only the latest `n`               |
| `--json`      | `false` | Print the (limited) array from the API |

### `scarn work-items comment <ref>`

Add a comment to a work item. Doesn't ask for confirmation. Prints the comment id and ends with `scarn work-items comments`.

```bash
scarn work-items comment acme/app#7 --body "Reproduced on main."
scarn work-items comment acme/app#7 --body @notes.md
```

| Flag                      | Default | Description                                                  |
| ------------------------- | ------- | ------------------------------------------------------------ |
| `--body <text\|@file\|->` | —       | Required. The comment, `@path` to read a file, `-` for stdin |
| `--json`                  | `false` | Print the created comment                                    |

### `scarn work-items answer <ref> <questionId>`

Answer a pipeline run's open question on a work item; the step waiting on it resumes. The answer is saved as a reply under the question's comment. `scarn inbox` and `scarn work-items view` show the question ids. A question that is already answered fails with `action_conflict` and nothing is saved. Doesn't ask for confirmation. Ends with `scarn work-items comments` and `scarn runs list --work-item`.

```bash
scarn work-items answer acme/app#7 0196a000-0000-7000-8000-0000000000f1 --body "Use Postgres."
```

| Flag                      | Default | Description                                                 |
| ------------------------- | ------- | ----------------------------------------------------------- |
| `--body <text\|@file\|->` | —       | Required. The answer, `@path` to read a file, `-` for stdin |
| `--json`                  | `false` | Print the answer comment                                    |

---

## `scarn store`

Read and write the project's key–value store: the data code steps keep between runs with [`ctx.store`](/scarn/guides/steps/#keep-data-between-runs). Values are JSON. Every subcommand prints text by default; `--json` prints the API response as one JSON document and nothing else on stdout. Every subcommand accepts `--project <owner/slug>` (defaults to `project` in `.scarn/scarn.jsonc`) and `--base-url <url>`. Reading needs the `store:read` project permission and writing `store:write`.

A namespace is 1–100 characters of `a-z`, `0-9`, `.`, `_`, `:` or `-`. A key is 1–200 characters of printable text and may contain `/`.

### `scarn store list [namespace]`

Without a namespace, list the store's namespaces. With one, list its entries in key order, one page at a time, and print the command for the next page. Text output ends with a usage line: entries and bytes, the plan's entry limit and the organization's storage limit, or "(no limit)".

```bash
scarn store list
scarn store list closed-digest
scarn store list closed-digest --prefix done: --all
```

| Flag            | Default | Description                                                    |
| --------------- | ------- | -------------------------------------------------------------- |
| `--prefix <p>`  | —       | Only keys starting with this. Needs a namespace                |
| `--after <key>` | —       | Start after this key: the previous page's last key             |
| `--limit <n>`   | `100`   | Entries per page, 1–100                                        |
| `--all`         | `false` | Follow every page instead of stopping after one                |
| `--json`        | `false` | Print the namespaces, or `{ items, nextAfter }`; no usage line |

### `scarn store get <namespace> <key>`

Print an entry's value as pretty JSON. A missing or expired key fails with `store_entry_not_found`.

```bash
scarn store get closed-digest last-sent
```

| Flag     | Default | Description                                                               |
| -------- | ------- | ------------------------------------------------------------------------- |
| `--json` | `false` | Print the whole entry: value, version, size, expiry and who last wrote it |

### `scarn store set <namespace> <key> [value]`

Set an entry to a JSON value. Give the value as an argument, or omit it (or pass `-`) to read it from stdin. A string value needs its JSON quotes. Prints the new version and size.

```bash
scarn store set closed-digest last-sent '"2026-12-01T00:00:00Z"'
scarn store set closed-digest settings -
scarn store set closed-digest lock '{"by":"me"}' --if-version 0 --ttl 3600
```

| Flag               | Default | Description                                                                      |
| ------------------ | ------- | -------------------------------------------------------------------------------- |
| `--if-version <n>` | —       | Write only if the entry is at this version; `0` means only if the key is missing |
| `--ttl <seconds>`  | —       | Expire the entry after this many seconds, 60 to 7,776,000 (90 days)              |
| `--json`           | `false` | Print the written entry                                                          |

### `scarn store rm <namespace> <key>`

Delete an entry. Deleting a missing key succeeds and says nothing was deleted.

```bash
scarn store rm closed-digest last-sent
```

| Flag               | Default | Description                                                                       |
| ------------------ | ------- | --------------------------------------------------------------------------------- |
| `--if-version <n>` | —       | Delete only if the entry is at this version; `0` means only if the key is missing |
| `--json`           | `false` | Print the API response                                                            |

### `scarn store apply <namespace> [file]`

Apply several sets and deletes to one namespace, all or nothing. The document comes from the file, or from stdin when the file is omitted or `-`. Each write takes its own `ifVersion`, and each set its own `ttlSeconds`. A key may not be in both `set` and `delete`, and one document holds at most 100 writes. If any write is refused, nothing is written and the error lists each failing key with its code.

```json
{
  "set": { "done:123": { "value": { "finishedAt": "2026-12-01T00:00:00Z" } } },
  "delete": { "pending:123": { "ifVersion": 4 } }
}
```

```bash
scarn store apply closed-digest writes.json
```

| Flag     | Default | Description                                      |
| -------- | ------- | ------------------------------------------------ |
| `--json` | `false` | Print `{ written, deleted, delta }` from the API |

### `scarn store usage`

Show the project's store entries against the plan's entry limit, and its bytes against the organization's storage limit, which artifacts, logs and sessions share. Each shows "(no limit)" when the plan has none.

```bash
scarn store usage
```

| Flag     | Default | Description                                                         |
| -------- | ------- | ------------------------------------------------------------------- |
| `--json` | `false` | Print `{ entries, bytes, limits: { maxEntries, maxStorageBytes } }` |

---

## `scarn files`

Browse, read and write the project's files, and browse the outputs Task runs wrote under the read-only `/runs`. Every subcommand prints text by default; `--json` prints the API response as one JSON document. Every subcommand accepts `--project <owner/slug>` (defaults to `project` in `.scarn/scarn.jsonc`) and `--base-url <url>`. Reading needs the `files:read` project permission and writing `files:write`. Paths start with `/`; a missing leading `/` is added. See [Files](/scarn/guides/files/) for folders, run outputs and limits.

### `scarn files ls [folder]`

List a folder (default `/`), folders first, following every page up to 2,000 entries. Under `/runs`, name each level by the name `ls` shows (pipeline, run, step; or `Other`, Task, Task run), or by its id or a run's short id. Run names are in UTC, like `2026-12-20 14:05 · 3f9a`, so quote them.

```bash
scarn files ls /reports -l
scarn files ls "/runs/nightly/2026-12-20 14:05 · 3f9a/e2e" --sort modified
```

| Flag                      | Default | Description                                                                 |
| ------------------------- | ------- | --------------------------------------------------------------------------- |
| `-l`, `--long`            | `false` | Show size, last modified (UTC) and who wrote each file (a user or Task run) |
| `--sort <name\|modified>` | `name`  | Sort by name, or by last modified, newest first                             |
| `--json`                  | `false` | Print `{ items, truncated }`                                                |

### `scarn files get <path>`

Download a file, or a run output under `/runs`, to `--out` or `./<file name>`. An existing local file is never overwritten.

```bash
scarn files get /reports/weekly.md --out weekly.md
```

### `scarn files find <query>`

Find files and run outputs whose path contains `<query>` (at least 2 characters), ignoring case; `%` and `_` match themselves. Text files whose content holds every word of `<query>` (each as a word prefix) are found too. Prints each hit's full path: files whose path matches first, by path, then files that matched on their content, by path, each followed by an indented line with the text around the match, then run outputs, newest first, under `/runs` with run names in UTC as `ls` shows them. Run outputs match on their path inside their run, not on pipeline, step or Task names, nor on their content. Expired outputs are marked `(expired)`. Follows every page up to 2,000 hits.

```bash
scarn files find weekly
scarn files find "quarterly revenue" --scope files
scarn files find trace.zip --scope runs
```

| Flag                         | Default | Description                                                  |
| ---------------------------- | ------- | ------------------------------------------------------------ |
| `--scope <all\|files\|runs>` | `all`   | Search Files, `/runs`, or both                               |
| `--json`                     | `false` | Print `{ items, truncated }`, each hit as the API returns it |

### `scarn files put <local> <path>`

Upload a local file. A path ending in `/` keeps the local file's name. Without `--overwrite`, an existing file at the path is left alone and the command fails with `file_exists`; with it, the file is replaced only if nobody changed it since the command read its revision.

```bash
scarn files put ./weekly.md /reports/
scarn files put ./weekly.md /reports/weekly.md --overwrite
```

### `scarn files save <id> <path>`

Save to Files: copy a run output into the project's Files so it outlives its 30-day retention. `<id>` is the artifact's id (`scarn artifacts list <taskRunId>` and `scarn files ls --json` under `/runs` show it), or a bundle's with `--bundle`. A path ending in `/` keeps the artifact's file name; a bundle's files are copied under the folder `<path>`, keeping their paths. Without `--overwrite`, nothing replaces an existing file and the command fails with `file_exists`. A bundle is saved all or nothing. An expired output fails with `FILES_SOURCE_EXPIRED`. The copy records you and the source Task run.

```bash
scarn files save 0196a000-0000-7000-8000-0000000000dd /reports/
scarn files save 0196a000-0000-7000-8000-0000000000ee /sites/latest --bundle --overwrite
```

| Flag          | Default | Description                                          |
| ------------- | ------- | ---------------------------------------------------- |
| `--bundle`    | `false` | The id is a bundle's; copy all its files as a folder |
| `--overwrite` | `false` | Replace files already at the destination             |
| `--json`      | `false` | Print `{ files }`, the files written                 |

### `scarn files mv <from> <to>`

Move or rename a file or folder with everything under it. It never replaces a file.

```bash
scarn files mv /reports /archive/reports
```

### `scarn files rm <paths..>`

Delete files after a confirmation prompt; paths without a file are skipped. Not on a TTY, pass `--yes`.

```bash
scarn files rm /reports/old.md /reports/older.md --yes
```

### `scarn files usage`

Show the project's files against the plan's file cap, its bytes against the organization's storage limit, and the largest file allowed.

```bash
scarn files usage
```

---

## `scarn work [project]`

Start this machine's background worker if it isn't running, add the project in the current checkout to it,
and return. The worker keeps claiming and running the project's steps after the command exits; a failing step
doesn't stop it. Follow it with `scarn worker status` and `scarn worker logs -f`. To fix the pipeline, run
`scarn pipelines design` again and tell the agent what happened (see [The run offer](#the-run-offer)).

Running it again for a project already on the worker updates that project's settings. Run it from inside the
project's git repository: the worker remembers the repository root, and saves the
project's limit, `--work-item-id` filter and `-k`, so the project comes back when the worker restarts. Only
`--work-item-id` filters what the worker claims. With `--dry-run` the command runs in the foreground instead and
only reports on the environment; nothing is added to the worker. To claim once in this terminal and exit, use
[`scarn worker start --foreground --once`](#scarn-worker-start-project).

```bash
scarn work
scarn work <owner/slug>
scarn work --dry-run
```

| Flag                             | Alias | Default                | Description                                                                                                  |
| -------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `--base-url <url>`               | —     | `https://api.scarn.io` | Override the API server URL                                                                                  |
| `--concurrency <n>`              | `-c`  | no project limit       | Max runs of this project at a time, within the worker's machine-wide limit                                   |
| `--work-item-id <id>`            | —     | —                      | Only process tasks for this work item ID                                                                     |
| `--preserve-runtime-on-complete` | `-k`  | `false`                | Keep runtime containers and workspace after each run (or, with `--dry-run`, after the report) for debugging  |
| `--dry-run`                      | —     | `false`                | Resolve a real step's environment, launch its runtime and OpenCode/MCP servers, and report health instead    |
| `--step-id <id>`                 | —     | —                      | Dry run only: fetch this step definition's real MCP servers to test                                          |
| `--global-only`                  | —     | `false`                | Dry run only: skip step-specific MCP injection and test whatever is already configured                       |
| `--pipeline-id <id>`             | —     | —                      | Dry run only: test this pipeline definition's first step — see [What a dry run tests](#what-a-dry-run-tests) |

The project's `.scarn/.env` is read again for every claim, so edits to it apply to the next run without a
restart. The worker's claim loop is tuned with environment variables set when the worker starts:
`SCARN_WORK_LEASE_DURATION_SECONDS` (default `30`), `SCARN_WORK_POLL_INTERVAL_MS` (`5000`),
`SCARN_WORK_MAX_POLL_INTERVAL_MS` (`600000`) and `SCARN_WORK_CONNECTED_MAX_POLL_INTERVAL_MS` (`3600000`).

#### Polling backoff

Each empty poll doubles the interval, starting from `SCARN_WORK_POLL_INTERVAL_MS`, up to
`SCARN_WORK_MAX_POLL_INTERVAL_MS`. The interval resets as soon as work is claimed. Set the two equal for a
fixed cadence. An idle worker can take up to `SCARN_WORK_MAX_POLL_INTERVAL_MS` to notice new work. The
10-minute default is deliberately longer than the database's 5-minute idle-suspend window, so idle workers
let the database sleep. Keep it at 15 minutes (`900000`) or less: the web app counts a machine with no push
connection as running only if it polled in the last 15 minutes, so a longer cap can show a running machine as
offline.

While the [push wake-up](/scarn/guides/workers/#push-wake-up) connection is up, new work wakes the worker
straight away, so the poll is only a safety net. An empty poll skips the doubling and sleeps for the larger of
`SCARN_WORK_MAX_POLL_INTERVAL_MS` and `SCARN_WORK_CONNECTED_MAX_POLL_INTERVAL_MS` (60 minutes by default).
While work is being claimed, the worker still polls every `SCARN_WORK_POLL_INTERVAL_MS`. If the connection
drops, the backoff returns to `SCARN_WORK_MAX_POLL_INTERVAL_MS` at once, and a longer sleep already under way
is cut short to match. Each (re)connect also triggers an immediate poll.

#### Which branch a run uses

`scarn work` doesn't use your checked-out branch. A step's repo settings, then `SCARN_BASE_WORK_BRANCH`, then
`baseWorkBranch` in `.scarn/scarn.jsonc`, then the remote's default pick it — see
[Base branch](/scarn/guides/workers/#base-branch). To run against a local branch, push it and name it in one of
those.

#### What a dry run tests

`--pipeline-id` resolves a pipeline to its first step by position — unambiguous, unlike a step id — and wins
over `--step-id` and `--global-only`. With none of the three, a project with no step definitions yet is
tested as `--global-only`; otherwise an interactive terminal picks a step, and a non-interactive one errors
with the available step ids.

The report prints `Runtime: <resolved description>` for the runtime actually
selected, rather than assuming a devcontainer. Named environments are read from
Scarn. The dry run checks out the same base branch as execution, from rules 3–6 of
[Base branch](/scarn/guides/workers/#base-branch). It renders the step's
`baseBranch` only when it uses just `{{env.…}}` tokens; otherwise it warns
`base branch depends on input; not checked` and carries on. The dry run tests
environment startup and health, not the step's prompt.

It never fetches project secrets. For each `secret` variable it prints where
the value would come from, and for each step MCP server its startup status:

```
Secret DB_PASSWORD (STAGING_DB_PASSWORD): will request from Scarn
Secret SERVICE_TOKEN: from .scarn/.env
MCP datadog: connected
MCP playwright: failed — <OpenCode's error>
```

It also predicts whether Scarn would withhold a secret it would request, and
prints a warning instead:

```
Secret NPM_TOKEN: not sent to workers; set NPM_TOKEN in .scarn/.env or turn on "Can be sent to workers" in Settings → Secrets
Secret DD_API_KEY: your project role can't receive secret values; set DD_API_KEY in .scarn/.env or ask an admin
```

A real run fails on such a secret with `SCARN_SECRET_WITHHELD`. If the dry run
can't check, it warns `Secrets: Could not check which secrets Scarn would
withhold (<reason>); a real run may still withhold some.` and prints those
secrets as `will request from Scarn`. Neither warning changes the exit code.

A server that isn't `connected` is an error line; in a real run it fails with
`SCARN_CONNECTOR_UNAVAILABLE` (see
[Startup gate](/scarn/guides/environments/#startup-gate)). With no step MCP
servers it prints `MCP servers: no step MCP servers`.

---

## `scarn worker`

Manage this machine's background worker: one long-running process that claims and runs Task runs for every
project added to it, within one machine-wide limit. See [Workers](/scarn/guides/workers/) for how it behaves.

Each CLI instance has its own worker: `scarn` and a linked `scarn-dev` never share one. Set
`SCARN_WORKER_INSTANCE=<name>` (lowercase letters, digits and dashes) to run a separate one, for example for
another server. An instance's files are in `~/.scarn/workers/<instance>/`, and its saved settings in
`~/.scarn/db.sqlite`.

Commands that talk to a running worker check that it runs the same version as the CLI and fail with
`worker_version_mismatch` otherwise; run `scarn worker stop && scarn worker start` after upgrading. `start`,
`stop` and `logs` skip the check. A command that needs a running worker exits `3` when there is none.

### `scarn worker start [project]`

Start this instance's worker in the background and return. If it's already running, it says so. The worker
restores every project saved for the instance; a project that can't be restored keeps its settings and shows
as an error in `status`. Its stdout and stderr go to `worker.stdio.log`, next to the worker log.

With `--foreground` the worker runs in this terminal instead: the first Ctrl-C lets running runs finish, the
second aborts them. Only one worker runs per instance; a second fails with `worker_already_running`.

With `--foreground --once` it doesn't start a worker at all: it claims once for one project from the current
checkout, waits for the runs it claimed and exits. Nothing is saved. If this instance's worker is running, the
runs count toward its machine-wide limit.

```bash
scarn worker start
scarn worker start --max-concurrency 4
scarn worker start --foreground
scarn worker start --foreground --once acme/app --work-item-id 0196a000-0000-7000-8000-0000000000aa -k
```

| Flag                             | Alias | Default                            | Description                                                                                               |
| -------------------------------- | ----- | ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `--foreground`                   | —     | `false`                            | Run the worker in this terminal instead of in the background                                              |
| `--max-concurrency <n>`          | —     | saved, else `1`                    | Machine-wide limit on runs at a time across every project; saved for the instance                         |
| `--base-url <url>`               | —     | `https://api.scarn.io`             | The server the instance works for, bound on its first start; another one fails `worker_base_url_mismatch` |
| `--once`                         | —     | `false`                            | With `--foreground`: claim once for one project and exit                                                  |
| `--concurrency <n>`              | `-c`  | `SCARN_WORK_CONCURRENCY`, else `1` | With `--once`: max runs at a time                                                                         |
| `--work-item-id <id>`            | —     | —                                  | With `--once`: only process tasks for this work item ID                                                   |
| `--preserve-runtime-on-complete` | `-k`  | `false`                            | With `--once`: keep runtime containers and workspace after each run                                       |

`[project]` only applies with `--once`; it defaults to `project` in `.scarn/scarn.jsonc`. With no saved limit,
`SCARN_WORK_CONCURRENCY` sets the first one.

### `scarn worker stop`

Stop this instance's worker and wait for it to exit. By default the worker stops claiming and lets its running
runs finish; the command lists them while it waits. `--force` aborts them instead, and each one is reported
`failed` with the code `WORKER_STOPPED`. Pressing Ctrl-C only stops the waiting: the worker keeps draining.
Saved settings are kept, so the next `start` restores every project.

```bash
scarn worker stop
scarn worker stop --force
```

| Flag      | Default | Description                                           |
| --------- | ------- | ----------------------------------------------------- |
| `--force` | `false` | Abort the running runs instead of letting them finish |

### `scarn worker status`

Show the worker (version, pid, server and machine-wide limit), each project with its state, settings and
errors, the runs in progress and the most recent finished runs. A project in `error` (its repository is
missing, the project is unavailable, or its login failed or now belongs to another user) claims nothing new
until it recovers; its running runs carry on, and it retries by itself. Exits `3` when no worker is running.

```bash
scarn worker status
scarn worker status --json
```

| Flag                | Default | Description                                               |
| ------------------- | ------- | --------------------------------------------------------- |
| `--json`            | `false` | Print the worker's health and status as one JSON document |
| `--recent-runs <n>` | `20`    | How many recent runs to show                              |

### `scarn worker logs [project]`

Show the worker log, `~/.scarn/workers/<instance>/worker.log`. It's read straight from disk, so it works when
the worker isn't running. The worker rotates it by size and by day. Lines are pretty-printed in a terminal and
printed as raw JSON lines when piped. `[project]` is a project ID, or the `owner/slug` of a project added to
the worker.

```bash
scarn worker logs
scarn worker logs acme/app -f
scarn worker logs --run 0196a000-0000-7000-8000-0000000000d1
```

| Flag         | Alias | Default | Description                                       |
| ------------ | ----- | ------- | ------------------------------------------------- |
| `--run <id>` | —     | —       | Only lines for this Task run ID                   |
| `--follow`   | `-f`  | `false` | Keep printing lines as they are written           |
| `--tail <n>` | —     | `200`   | How many of the last matching lines to show first |

For one run's own output (the agent's conversation and its devcontainer), use [`scarn logs`](#scarn-logs-id).

### `scarn worker config`

Show or change the worker's settings. Without flags it prints the instance's saved settings (instance,
base URL, max concurrency), read from disk, so it works when the worker is stopped. With a flag it changes
the running worker's settings. The worker saves them for the instance, so they also apply after a
restart. Lowering the limit only affects new claims: runs already going finish.

```bash
scarn worker config
scarn worker config --max-concurrency 2
```

| Flag                    | Description                                                       |
| ----------------------- | ----------------------------------------------------------------- |
| `--max-concurrency <n>` | Machine-wide limit on runs at a time across every project (saved) |

### `scarn worker add [project]`

Add the project in the current checkout to the running worker, or update its settings. `scarn work` does
the same after starting the worker. It takes `scarn work`'s flags except the dry-run ones. A project on another
server than the worker's is refused (`worker_base_url_mismatch`).

```bash
scarn worker add
scarn worker add acme/app -c 2
```

### `scarn worker remove <project>`

Remove a project, by `owner/slug` or ID, from the running worker. Its runs already in progress finish, and the
command names them.

```bash
scarn worker remove acme/app
```

### `scarn worker cancel <taskRunId>`

Cancel a Task run's Task on the server, then stop the run if this machine's worker is running it. A run on
another worker stops on that worker's next heartbeat. The server cancel happens even with no local worker. A
code Task can't be stopped (`action_rejected`). Cancelling a Task that a pipeline step owns cancels the whole
pipeline run, so the command asks first; `--yes` skips the question.

```bash
scarn worker cancel 0196a000-0000-7000-8000-0000000000d1
scarn worker cancel 0196a000-0000-7000-8000-0000000000d1 --yes
```

---

## `scarn runtime`

Utilities for managing the local execution environment.

### `scarn runtime cleanup-networks`

Remove unused Docker networks created by prior worker runs.

```bash
scarn runtime cleanup-networks
scarn runtime cleanup-networks --verbose
```

| Flag        | Description                                 |
| ----------- | ------------------------------------------- |
| `--verbose` | Print names of networks as they are removed |

---

## `scarn hello [name]`

Print a greeting.

```bash
scarn hello          # Hello, world!
scarn hello Alice    # Hello, Alice!
```

---

## `scarn report-bug`

File a bug report against the CLI. By default it opens a prefilled GitHub issue in your browser.

```bash
scarn report-bug
scarn report-bug --title "..." --description "..." --no-browser
```

| Flag                         | Default | Description                                                               |
| ---------------------------- | ------- | ------------------------------------------------------------------------- |
| `--title <text>`             | —       | Short summary of the bug                                                  |
| `--description <text>`       | —       | Detailed description                                                      |
| `--browser` / `--no-browser` | `true`  | Open the prefilled issue in a browser; `--no-browser` prints the URL only |

---

## `scarn telemetry`

Manage the CLI's onboarding-funnel observability reporting. See
[Observability](/scarn/reference/observability/) for what's collected and why, the
`status`/`disable`/`enable` subcommands, and the opt-out environment
variables.

---

## Exit codes

| Code  | Meaning                                                                                         |
| ----- | ----------------------------------------------------------------------------------------------- |
| `0`   | Success                                                                                         |
| `1`   | Any failure; the message is on stderr                                                           |
| `3`   | `worker status`, `config`, `add` and `remove` found no running worker (`worker_not_running`)    |
| other | `pipelines design` and `pipelines push` pass through a non-zero exit from the TUI / push script |

### Failure codes

When a command fails, the failure is classified with one of these codes —
the `code` on the [`cli_command_failed`](/scarn/reference/observability/) event. The process still exits `1`
unless noted above.

| Code                             | Meaning                                                                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not_in_git_repo`                | No directory at or above the current one contains `.git`                                                                                                               |
| `no_origin_remote`               | The repository has no `origin` remote                                                                                                                                  |
| `not_signed_in_noninteractive`   | Not signed in, and the terminal can't run the device login                                                                                                             |
| `session_invalid`                | The API rejected your saved session; run `scarn auth login` again                                                                                                      |
| `device_login_expired`           | The device-flow login expired or timed out before you approved it                                                                                                      |
| `device_login_denied`            | You denied the device-flow login in the browser                                                                                                                        |
| `device_login_failed`            | The device-flow login failed for another reason                                                                                                                        |
| `runtime_download_failed`        | The pinned OpenCode runtime could not be downloaded                                                                                                                    |
| `no_tty`                         | The command needs an interactive terminal                                                                                                                              |
| `opencode_login_failed`          | `opencode auth login` exited with an error, or closed without connecting a provider                                                                                    |
| `project_handoff_unresolved`     | `init` waited 15 minutes and no project for this repo was created                                                                                                      |
| `project_handoff_noninteractive` | No project for this repo, and no interactive terminal to hand off to a browser                                                                                         |
| `no_project_id`                  | `design` couldn't identify the project and none was entered                                                                                                            |
| `no_work_item`                   | No work item was chosen: the picker or the description prompt was cancelled or left blank                                                                              |
| `work_item_create_failed`        | The server rejected creating the work item you described                                                                                                               |
| `no_package_manager`             | Neither `bun` nor `npm` is on your `PATH` to install the builder's dependencies                                                                                        |
| `builder_install_failed`         | Installing the builder's dependencies failed                                                                                                                           |
| `run_queue_failed`               | The run offer could not queue the run                                                                                                                                  |
| `push_failed`                    | `pipelines push` failed: no builder directory, missing dependencies, or the push script exited non-zero                                                                |
| `push_connection_url_mismatch`   | `pipelines push` published, but an MCP server's URL isn't the URL of the connection its `auth` names                                                                   |
| `sdk_version_unsupported`        | Your installed `@scarn/sdk` is outside the range this `scarn` supports: upgrade the SDK in the builder directory, or upgrade `scarn`                                   |
| `pipeline_list_failed`           | The server rejected `pipelines list`                                                                                                                                   |
| `automation_request_failed`      | The server rejected an `automations` command, e.g. enabling a work-item automation                                                                                     |
| `automation_schedule_busy`       | `automations run` found a run of the schedule still open, so no Task started                                                                                           |
| `build_failed`                   | `pipelines build` couldn't run: no builder directory, missing dependencies, or no runtime                                                                              |
| `build_check_failed`             | `pipelines build --check` found missing, out-of-date or invalid pipeline JSON                                                                                          |
| `designer_exited_nonzero`        | The designer TUI exited with a non-zero code                                                                                                                           |
| `invalid_usage`                  | The command line was rejected: unknown command or flag, or a missing argument                                                                                          |
| `confirmation_required`          | A command that changes something needs confirmation, and there is no terminal to ask in: pass `--yes`                                                                  |
| `work_item_lookup_failed`        | The server rejected looking up a work item by id, URL or platform key                                                                                                  |
| `body_unreadable`                | The file named by `--body @path` could not be read                                                                                                                     |
| `action_not_found`               | An action's target doesn't exist: the pipeline run, step, attempt, Task or question                                                                                    |
| `action_forbidden`               | The server refused an action because you lack the permission it needs                                                                                                  |
| `action_conflict`                | An action raced a change: a stale Task retry, or a question that is no longer open                                                                                     |
| `action_rejected`                | The server rejected an action in the target's current state, e.g. retrying a pipeline step's Task                                                                      |
| `action_failed`                  | An action failed for another reason; the server's message is on stderr                                                                                                 |
| `worker_already_running`         | `worker start --foreground` found a background worker already running for this instance                                                                                |
| `worker_start_failed`            | `worker start` spawned the background worker but it did not answer within 15 seconds                                                                                   |
| `worker_base_url_mismatch`       | `worker start --base-url` or `worker add` named another server than the one the instance is bound to                                                                   |
| `worker_not_running`             | A `worker` command needs the instance's background worker and none is running (exit `3`)                                                                               |
| `worker_version_mismatch`        | The running worker is another version or protocol than this CLI; run `worker stop && worker start`                                                                     |
| `worker_unresponsive`            | The worker's process is alive but its control API does not answer                                                                                                      |
| `worker_request_failed`          | The worker answered a control-API request with an error                                                                                                                |
| `loopback_port_in_use`           | `connections connect` or `reconnect` couldn't listen for the sign-in redirect: the port is in use                                                                      |
| `loopback_timeout`               | No sign-in redirect arrived within 5 minutes                                                                                                                           |
| `loopback_cancelled`             | The sign-in was cancelled with Ctrl-C before the redirect arrived                                                                                                      |
| `connection_not_found`           | `connections reconnect` named a connection the project doesn't have                                                                                                    |
| `connection_request_failed`      | The server rejected a `connections` request, or `import-openapi` couldn't fetch the spec                                                                               |
| `connection_completion_failed`   | Scarn couldn't finish the sign-in, e.g. access wasn't granted or the attempt expired                                                                                   |
| `connection_client_required`     | The server lets Scarn register no client of its own: add `oauth.clientId` to your MCP config                                                                           |
| `connection_key_invalid`         | `connections set-key` named an unknown service, method, field or option choice, or a field was missing; `add-key` had a placeholder without a field or an unused field |
| `connection_definition_invalid`  | `connections http save` was given a file that isn't valid JSON or breaks the definition rules (each problem is listed), or `import-openapi` couldn't import the spec   |
| `connection_tool_error`          | `connections http test` called a tool that returned an error; its message is printed                                                                                   |
| `store_entry_not_found`          | `store get` named a key that is missing or expired                                                                                                                     |
| `store_write_refused`            | The server refused a `store` write: a version conflict, a limit or the secret check. The message lists each failing key                                                |
| `store_request_failed`           | The server rejected another `store` request; its message is on stderr                                                                                                  |
| `file_not_found`                 | A `files` path, or a `/runs` name, matched nothing                                                                                                                     |
| `file_exists`                    | `files put` or `files save` found a file at the path; pass `--overwrite` to replace it                                                                                 |
| `file_write_refused`             | The server refused a `files` write: a revision conflict, an invalid or read-only path, or a limit                                                                      |
| `files_request_failed`           | The server rejected another `files` request; its message is on stderr                                                                                                  |
| `unknown`                        | Anything not classified above                                                                                                                                          |

These are the CLI's own failures. A push the server rejects fails with `push_failed`; the server's code is in the message, for example `CONNECTOR_ID_RESERVED` when a `defineConnector` uses a catalog connector's id. A Task run the worker aborts has its own error code on the server: a run
aborted by [`scarn worker stop --force`](#scarn-worker-stop) fails with `WORKER_STOPPED`. A run whose base
branch isn't on `origin` fails with `SCARN_REPO_BRANCH_NOT_FOUND`; one whose `baseBranch` renders empty or to an
invalid branch name, names a secret variable, or uses `WorkBranch.base()` on a base the step didn't name fails
with `SCARN_REPO_BRANCH_INVALID` — see [Base branch](/scarn/guides/workers/#base-branch). A `Repo.commit(sha)` run
whose commit isn't on `origin` fails with `SCARN_COMMIT_NOT_FOUND`. A run that needs a
project secret Scarn won't send to the worker fails before launch with `SCARN_SECRET_WITHHELD` — see
[Sending values to workers](/scarn/guides/secrets/#sending-values-to-workers). A run whose connector has no machine key and no ready project connection, including one that [needs approval](/scarn/reference/connectors/#approval-on-change), fails before launch with `MANAGED_CONNECTION_NOT_READY`. The environment codes
are in [Failure codes](/scarn/guides/environments/#failure-codes).

`pipelines push`, `build`, `studio`, `mcp pull` and the worker's code steps check the `@scarn/sdk` installed next to your pipeline files before running them. An SDK too old for this `scarn` fails with `Upgrade @scarn/sdk to >= X`: run `npm install @scarn/sdk@latest` (or your package manager's equivalent) in `.scarn/pipeline-builder/`. An SDK newer than this `scarn` knows fails with `Upgrade scarn`: run `npm i -g @scarn/cli@latest`. A worker running a code step fails its Task with the same message.
