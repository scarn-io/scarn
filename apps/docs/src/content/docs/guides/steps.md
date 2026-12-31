---
title: Defining Steps
description: Create reusable, versioned computation units with typed inputs and outputs
---

A **step** is the atomic unit of work in Scarn. Each step has a typed input schema, a result schema, an agent prompt, and optionally the names of the errors it can fail with.

## Basic step

```typescript
import { defineStep } from "@scarn/sdk";
import { z } from "zod";

export const summarizeStep = defineStep({
  key: "summarize-text",
  name: "Summarize Text",
  agentPrompt: "Summarize the provided text concisely.",
  input: z.object({
    text: z.string(),
  }),
  result: z.object({
    summary: z.string(),
  }),
  status: "active",
});
```

The agent is automatically given the step's input as default context — the full input JSON is injected into the prompt when the step runs. You do **not** need to interpolate fields like `input.text` into `agentPrompt` for the agent to see them. Referencing input fields (see [Prompt context](#prompt-context)) is optional and only inlines a specific value into your instructions.

## `defineStep` options

| Field          | Type                                                                             | Required | Description                                                                                                                                                             |
| -------------- | -------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`          | `string`                                                                         | Yes      | Unique identifier for this step within the project                                                                                                                      |
| `name`         | `string`                                                                         | Yes      | Human-readable display name                                                                                                                                             |
| `version`      | `number`                                                                         | No       | Deprecated and ignored: the server numbers step versions. Push warns when it is set.                                                                                    |
| `description`  | `string`                                                                         | No       | Brief description shown in the UI                                                                                                                                       |
| `agentPrompt`  | `string \| ((context) => string)`                                                | Yes      | AI prompt given to the worker agent when executing this step                                                                                                            |
| `input`        | `ZodType`                                                                        | No       | Zod schema for the args a pipeline passes when it calls the step                                                                                                        |
| `result`       | `ZodType`                                                                        | No       | Zod schema for the step's output                                                                                                                                        |
| `errors`       | `string[]`                                                                       | No       | Error names the step can fail with. See [Declared errors](#declared-errors)                                                                                             |
| `retry`        | `{ on: string[]; maxAttempts: number }[]`                                        | No       | How a standalone Task of the step retries a named failure. `maxAttempts` counts every attempt of a turn, the first included, so `1` never retries                       |
| `turns`        | `{ until: "finished", max: number }`                                             | No       | Lets the step's Task pause for a person and take up to `max` more turns. Without it, a hand-over ends the Task. See [Conversations and turns](#conversations-and-turns) |
| `concurrency`  | `{ max, waiting, per? }`, a `defineConcurrencyGroup` handle, or an array of them | No       | How many Tasks of this step may be live at once, and how many more may wait. See [Limiting concurrency](#limiting-concurrency)                                          |
| `connectors`   | `Record<string, Connector>`                                                      | No       | The MCP servers the step runs with, each built with `defineConnector` together with its values and health checks. See [Connectors](#connectors)                         |
| `healthChecks` | `StepHealthCheck[]`                                                              | No       | `cli` checks and non-MCP `tool` checks forced against the environment before the agent is prompted. See [Health checks](#health-checks)                                 |
| `features`     | `StepFeature[]`                                                                  | No       | Built-in feature plugins that extend the result schema and prompt                                                                                                       |
| `status`       | `"draft" \| "active"`                                                            | No       | Draft steps are not executed; defaults to `"active"`                                                                                                                    |
| `environment`  | `{ runtime?, vars?, repo? }`                                                     | No       | Where the step runs, which environment variables it gets, and what it does to your repository. Declare it before `agentPrompt`. See [Environment](#environment)         |

## Prompt context

`agentPrompt` can be a raw string, but the recommended form is a function that receives a typed prompt context. This gives autocomplete for step input fields and supported runtime variables.

```typescript
export const browserReproStep = defineStep({
  key: "browser-repro",
  name: "Browser Repro",
  input: z.object({
    title: z.string(),
  }),
  agentPrompt: ({ input, env, scarn }) => `
Open ${env.BASE_URL}.
Investigate the issue titled ${input.title}.
Save traces and screenshots to ${scarn.artifactsDir}.
`,
});
```

Available scopes:

| Scope   | Use for                                                            |
| ------- | ------------------------------------------------------------------ |
| `input` | Fields from the `input` schema and any pipeline-bound step input   |
| `env`   | The worker's environment, or the step's `environment.vars` (below) |
| `scarn` | Scarn-provided runtime values                                      |

Scarn currently provides `scarn.artifactsDir`, which points to the directory whose contents will be uploaded as step artifacts after the run. For a file you want to show in a comment, prefer the `scarn-submit-artifact` tool (see [Attaching artifacts to comments](#attaching-artifacts-to-comments)).

The function form compiles to the same template syntax Scarn stores internally, such as `{{input.title}}` and `{{env.BASE_URL}}`. Existing raw tokens still work, but new steps should prefer scoped variables.

Without named or inline variable declarations, `env` falls back to the worker's environment: `.scarn/.env` merged over the worker's `process.env`. With inline [`environment.vars`](#environment-variables), the prompt's `env` is **strict**—only declared, non-secret keys. A [`defineEnvironment`](/scarn/reference/sdk/#defineenvironmentoptions) handle is typed the same way from its `vars`. An environment named by string has its keys resolved at launch rather than inferred by TypeScript; secret values are still excluded.

## Environment

`environment` accepts a named environment (its handle or its name) or inline settings for **where** a step runs (`runtime`), its preferred `branch`, and its environment variables (`vars`). It is accepted by `defineStep()` and [`defineCodeStep()`](#code-steps). Repository write policy is the separate top-level `repo` option. See [Environments](/scarn/guides/environments/) for named environments, defaults, and branch precedence.

```typescript
import { defineStep, Runtime, Env } from "@scarn/sdk";
import { z } from "zod";

export const buildFrontend = defineStep({
  key: "build-frontend",
  name: "Build Frontend",
  input: z.object({ targetUrl: z.string() }),
  environment: {
    runtime: Runtime.devcontainer({
      config: ".devcontainer/frontend/devcontainer.json",
    }),
    vars: ({ input }) => ({
      TARGET_URL: input.targetUrl,
      PROFILER_TOKEN: Env.inherit({ secret: true }),
    }),
  },
  agentPrompt: ({ env }) => `Build the frontend and profile ${env.TARGET_URL}.`,
});
```

The inline fields and top-level `repo` types are listed in the
[SDK reference](/scarn/reference/sdk/#stepdefinition-options).

:::caution
Declare `environment` **before** `agentPrompt`. TypeScript infers the keys declared in `vars` into the prompt's `env`, so `environment` has to come first in the object for `agentPrompt`'s `env` to be typed from it.
:::

### Repo config first, step overrides second

A step runs with your repository's own config by default: `.devcontainer/` for the container, `.opencode/` for OpenCode config, plugins, tools and MCP servers, and `.scarn/` for local settings. Put anything every step needs there, so it lives in one place and works the same outside Scarn.

Put config in the step only when it is about that step: a different devcontainer config, the variables this step needs, its repo access, the MCP servers it mounts, and its health checks. Scarn stores only these overrides; a step that sets none runs with the repo config as is.

### Runtime

`runtime` controls where a step runs. Every runtime gets a repository checkout; see [defaults](/scarn/guides/environments/#defaults) for automatic selection.

| Runtime                  | What the worker sets up                                                                                                                                                                                | Use for                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `Runtime.devcontainer()` | Clones your repository and launches your devcontainer; the agent runs **inside** that container.                                                                                                       | Steps needing your project's toolchain.                                 |
| `Runtime.managed.<id>()` | Clones your repository into a worker-supplied image instead of your devcontainer; the agent runs **inside** that container. See [Managed runtimes for agent steps](#managed-runtimes-for-agent-steps). | Steps that read or change code but don't need your project's toolchain. |
| `Runtime.host()`         | Clones your repository and runs the agent on the worker host without a container.                                                                                                                      | Steps using the host's tools without Docker isolation.                  |

```typescript
import { defineStep, Runtime } from "@scarn/sdk";
import { z } from "zod";

export const classifyStep = defineStep({
  key: "classify-ticket",
  name: "Classify Ticket",
  environment: { runtime: Runtime.host() },
  input: z.object({ title: z.string(), body: z.string() }),
  result: z.object({ category: z.string() }),
  agentPrompt: ({ input }) =>
    `Classify this ticket into a single category:\n\n${input.title}\n${input.body}`,
});
```

`Runtime.host()` skips container startup, not the clone. Bound input, prompts, results, and MCP servers work against that checkout, including repository [`ref`](#referencing-a-server-from-your-repository) servers. It takes no options and cannot name a devcontainer config. Use top-level `repo: Repo.readOnly()` if the worker should not commit or push.

See [Running Workers](/scarn/guides/workers/) for how each runtime is executed.

#### Selecting a devcontainer config

By default the worker launches `.devcontainer/devcontainer.json`, falling back to `devcontainer.json` at the repository root. A repository can keep more than one config (a frontend image, a perf image, a CI image); pass `config` to pick one for a step:

```typescript
environment: {
  runtime: Runtime.devcontainer({
    config: ".devcontainer/frontend/devcontainer.json",
  }),
},
```

`config` is the **full repo-relative path** to the file. There is no name shorthand.

- The file name must be `devcontainer.json` or `.devcontainer.json`. This is the devcontainer CLI's own rule for `--config`.
- The path must be relative to the repository root: no leading `/`, no drive letter, no backslashes, and no `..` segment. A leading `./` is stripped. It can be at most 255 characters.
- These rules are checked by the server when you push (a `422`, before anything is written; `scarn pipelines studio` checks them offline), and again by the worker before launch.

An explicit `config` has **no fallback**. The worker does not go looking for another config if yours is missing, because that would run the step in a different container than the one you chose. If the file does not exist, the step fails before the container launches:

```
Devcontainer config not found: .devcontainer/frontend/devcontainer.json (branch "main")
```

The error names the path and the branch it was looked up on.

:::note[The config comes from the branch the step is based on]
The worker reads the config from the checkout the step starts from. For the first step in a pipeline that is your base branch (see [Base branch](/scarn/guides/workers/#base-branch)); for a later step it is the work branch of the nearest earlier step that produced one. So an earlier step can add, change, or remove a config that a later step selects. The config must exist on that branch, not only on your default branch.
:::

The worker patches the config it launches (to add mounts, ports, and `containerEnv`). That patched file is **not** committed to the step's work branch, wherever it lives. See [Set up a dev container](/scarn/how-to/devcontainer/#multiple-configs) for writing an alternate config.

#### Runtime for code steps

[`defineCodeStep()`](#code-steps) takes the same named or inline `environment`, with one restriction: **host is not supported**. Code steps require a container runtime. Inline `Runtime.host()` is a type error, a handle whose runtime is host throws when the step is defined, and a name resolving to host fails at launch.

A code step runs in a **managed runtime** by default: a small container the worker supplies, so the step does not boot your project's devcontainer to run a plain function. The worker owns the image, the generated config and the dependency install; your repository holds nothing for it. Pick one with `Runtime.managed.<id>()`, or opt out with `Runtime.devcontainer()` to run in your project's devcontainer (or the config it selects) instead.

```typescript
import { defineCodeStep, Runtime } from "@scarn/sdk/steps";

export const lookupCriteria = defineCodeStep({
  key: "lookup-criteria",
  name: "Lookup Criteria",
  environment: { runtime: Runtime.managed.node24() },
  fn: lookupCriteriaFn,
});

export const needsProjectToolchain = defineCodeStep({
  key: "needs-project-toolchain",
  name: "Needs Project Toolchain",
  environment: { runtime: Runtime.devcontainer() },
  fn: needsProjectToolchainFn,
});
```

| Identifier | Image                   | Runtime | Install, run in `.scarn/pipeline-builder`                                                                                                                                                                                                         |
| ---------- | ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun1`     | `oven/bun:1.4.4-debian` | Bun 1.x | `bun install --production`, whichever lockfile is present or none                                                                                                                                                                                 |
| `node24`   | `node:24-bookworm-slim` | Node 24 | `npm install --omit=dev --no-audit --no-fund` for `package-lock.json`, `yarn.lock` or no lockfile; `corepack pnpm install --prod` for `pnpm-lock.yaml`; `bun.lock` or `bun.lockb` is not read by npm, so it installs without it and logs a notice |

For automatic runtime selection, see the [defaults table](/scarn/guides/environments/#defaults). An identifier is the runtime plus its major line. Within a line the worker floats minor and patch versions, so a worker upgrade can move the image under your step. A new major is a new identifier.

How the install works:

- Each image contains one runtime: `bun1` has Bun and no Node, `node24` has Node and no Bun. The worker runs the step with the runtime the identifier names.
- The install runs on every execution, before your function. A failing install fails the step.
- When several lockfiles are present, the first of `bun.lock`, `bun.lockb`, `pnpm-lock.yaml`, `yarn.lock`, `package-lock.json` decides.
- With no lockfile the install is a plain install, never a frozen one. The pipeline-builder scaffold gitignores lockfiles, so a fresh clone usually has none.
- A lockfile the install generates, where your repository had none, is deleted afterwards.
- A `Repo.readWrite()` step never commits the install's output (`node_modules`, `bun.lock` and `package-lock.json` under `.scarn/pipeline-builder`), even in a repository that does not gitignore them.

Runtime-specific behavior to know about:

- **`bun1` skips dependency `postinstall` scripts** unless the package is listed in `trustedDependencies` in `.scarn/pipeline-builder/package.json`. `node24` runs them. A dependency that needs a native build or a binary download can install cleanly on `bun1` and then fail when it is imported or run.
- **`node24` does not resolve extensionless relative imports.** `import { x } from "./helpers"` fails with `ERR_MODULE_NOT_FOUND`; write `./helpers.ts`, or use `bun1`.
- **A code step's working directory is the workspace** (the repository root in the container), not the image's default directory. This applies to every code step, including ones on `Runtime.devcontainer()`.

:::note[Behavior change for existing `Runtime.devcontainer()` code steps]
Before managed runtimes, a code step's working directory was whatever the container image set (for example `/home/bun/app` or `/`), so relative paths in `fn` behaved differently per image. It is now always the workspace. A step that relied on the old directory needs updating.
:::

A managed step has no `config`, and `repo` follows the usual rules: `Repo.readWrite()` (the default), `Repo.readOnly()` or `Repo.commit(sha)`.

With `Runtime.devcontainer()` the runner script executes in your container. A container selected with a non-default `config` must provide a JavaScript runtime for it: the runner uses `bun` if it is on `PATH`, otherwise `node`. That is up to the author of the config.

#### Managed runtimes for agent steps

`defineStep()` accepts `Runtime.managed.<id>()` too. The worker clones your repository into the managed image and runs the agent inside that container, with the same OpenCode runtime it mounts into a devcontainer. Unlike on a code step, it does not install `.scarn/pipeline-builder` dependencies.

```typescript
import { defineStep, Repo, Runtime } from "@scarn/sdk";

export const reviewStep = defineStep({
  key: "review",
  name: "Review",
  environment: { runtime: Runtime.managed.bun1() },
  repo: Repo.readOnly(),
  agentPrompt: "Review the changes on this branch.",
});
```

- Automatic runtime selection follows the [environment defaults](/scarn/guides/environments/#defaults).
- Top-level `repo` is `Repo.readWrite()` (the default), `Repo.readOnly()` or `Repo.commit(sha)`, with the same commit and push behavior as a devcontainer step.
- The image has only the runtime its identifier names (Bun or Node) and the clone. If the agent needs your project's toolchain, services or setup commands, use `Runtime.devcontainer()`.
- Multi-turn steps restore their agent session across hand-offs, as on a devcontainer.

### Repo access

Top-level `repo` controls what the worker does with the repository clone: whether the step gets a [work branch](/scarn/guides/workers/#work-branches), and whether its changes are committed and pushed. Pick one of three modes:

| Mode               | What the worker does                                                                                                                         | Use for                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `Repo.readWrite()` | Creates a work branch, then commits the agent's changes and pushes the branch when the step succeeds. This is the default for every runtime. | Steps that change code.                              |
| `Repo.readOnly()`  | Clones and checks out the base branch, but creates no work branch, commits nothing, pushes nothing, and reports no `workBranch`.             | Steps that only read code: triage, analysis, review. |
| `Repo.commit(sha)` | Clones and checks out exactly that commit, detached. Creates no work branch, commits nothing, pushes nothing, and reports no `workBranch`.   | Steps that must run on one commit: CI checks.        |

All modes are supported on every runtime, including host. [`defineCodeStep()`](#code-steps) accepts the same top-level option.

A `readWrite` step's Task holds the [repo grant](/scarn/guides/repo-access/#the-repo-grant), so starting one needs the project permission `code:write` (the **Write** and **Admin** roles have it); without it the start is refused with `CODE_WRITE_REQUIRED`. Only a worker whose owner has `code:write` claims its runs. A `readOnly` or `commit` step needs neither.

```typescript
import { defineStep, Repo } from "@scarn/sdk";
import { z } from "zod";

export const triage = defineStep({
  key: "triage",
  name: "Triage",
  repo: Repo.readOnly(),
  agentPrompt: "Find the code behind this report and summarize it.",
});

export const implement = defineStep({
  key: "implement",
  name: "Implement",
  input: z.object({ title: z.string() }),
  result: z.object({ summary: z.string() }),
  repo: ({ result }) => Repo.readWrite({ message: `fix: ${result.summary}` }),
  agentPrompt: ({ input }) => `Fix: ${input.title}`,
});
```

#### `Repo.readWrite` options

| Option           | Type                                         | Default                | Description                                                                                             |
| ---------------- | -------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `message`        | `string`                                     | `scarn: task <taskId>` | The commit message, rendered from the step's input and its result                                       |
| `onPushFailure`  | `"fail" \| "warn"`                           | `"fail"`               | Whether a failed push fails the step (`"fail"`) or is logged and ignored (`"warn"`)                     |
| `gitCredentials` | `"auto" \| "none"`                           | `"auto"`               | Whether git in the container gets the worker's git credentials. See [Git credentials](#git-credentials) |
| `baseBranch`     | `string`                                     | none                   | The branch to start from. See [Branches](#branches)                                                     |
| `workBranch`     | `WorkBranch.create()` \| `WorkBranch.base()` | `WorkBranch.create()`  | Which branch the step commits to. See [Branches](#branches)                                             |

`Repo.readOnly()` takes `gitCredentials` and `baseBranch`. `Repo.commit(sha)` takes `gitCredentials`.

**Commit message.** `repo` is a function of `{ input, result, env }`, the same way `vars` is a function of `{ input }`: both are typed from the step's `input` and `result` schemas, and a template literal built from them (`` `fix: ${result.summary}` ``) becomes a `{{result.summary}}` token that the worker renders when the step finishes. Write the string with a prefix before the interpolation, since a bare `` `${result.summary}` `` trips a lint rule. A static `Repo.readWrite({ message: "fix: {{result.summary}}" })` is the same thing, and the common case when the message needs no tokens.

- Only `{{input.…}}` and `{{result.…}}` tokens are allowed. `{{env.…}}` is rejected, so an environment value can never reach git history.
- `{{workItem.…}}` tokens are rejected, in `message` and `baseBranch` alike. To put the ticket's key or title in a message, add it to the step's input and bind it in the pipeline from [the run's input](/scarn/guides/pipelines/#input), as in [A ticket branch](#branches) below.
- The template is one line and at most 500 characters.
- The rendered text carries agent output, so the worker reduces it to a safe subject: whitespace runs collapse to one space, control characters are stripped, and the subject is cut to 200 characters. If nothing is left (an empty template, or tokens that render empty), the message is `scarn: task <taskId>`.
- The same message is used for the superproject commit and for each submodule commit.

**Push failure.** By default a failed push of the work branch, or of a submodule's copy of it, fails the step with a message naming the branch and the underlying git error. See [Work branches](/scarn/guides/workers/#work-branches) for the behavior change this made and the consequences.

#### Branches

Three settings pick the branch a step starts from and the branch it commits to. Each default matches what a step does without them.

| Setting      | Modes                   | Values                                                                                                             | Default                                                                               |
| ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `baseBranch` | `readWrite`, `readOnly` | A single-line template for the branch to start from. When set, it beats the previous step's work branch            | none: the previous step's work branch, else the worker's, project's or remote default |
| `workBranch` | `readWrite`             | `WorkBranch.create()`: a new `scarn/<key>-<id>`. `WorkBranch.base()`: commit onto the branch the step started from | `WorkBranch.create()`                                                                 |

The full order, and how the previous step's branch is chosen, is in [Base branch](/scarn/guides/workers/#base-branch). The same Task continuing its own work (a yielded run, a retry after success) always starts from its own branch, even when `baseBranch` is set.

**`baseBranch` tokens.** The worker renders the template before it checks out. It may use:

- `{{input.…}}`: the step's input.
- `{{env.X}}`: a variable declared in the step's environment, inline or named. It must be an `Env.value` or a non-secret `Env.inherit`. It reads the step's environment, never the raw worker environment, so `X` must be in the environment's `vars`. Secret variables are rejected, because branch names end up in logs, git and the UI.

There's no `{{result.…}}`: the step has no result before it runs, and no `{{workItem.…}}`: bind the ticket key into the step's input instead. Write tokens with the `repo` function's `env` and `input`, as for `message`. With an inline environment that has `vars` as a function, declare `environment` before `repo` so `env` is typed. A template without tokens must be a valid branch name, and it's at most 255 characters.

An undeclared or secret `{{env.X}}` is rejected when you define the step (a handle or inline `vars`), at publish (`REPO_BASE_BRANCH_INVALID`), and when the run starts, since the environment can change after publish.

**A ticket branch.** Say each ticket has an `ephemeral-<ticket>` branch, and the worker's `.scarn/.env` sets `TICKET_NUMBER`:

```typescript
// .scarn/pipeline-builder/environments.ts
export const frontend = defineEnvironment({
  name: "frontend",
  runtime: Runtime.devcontainer({
    config: ".devcontainer/frontend/devcontainer.json",
  }),
  vars: {
    TICKET_NUMBER: Env.inherit(),
  },
});
```

```typescript
// .scarn/pipeline-builder/steps.ts
import { defineStep, Repo, WorkBranch } from "@scarn/sdk";
import { frontend } from "./environments";

// Start from the previous step's work, else ephemeral-<ticket>;
// commit to a new scarn/fix-ui-bug-<id> branch.
export const fixUiBug = defineStep({
  key: "fix-ui-bug",
  environment: frontend,
  repo: ({ env, input }) =>
    Repo.readWrite({
      baseBranch: `ephemeral-${env.TICKET_NUMBER}`, // stored as "ephemeral-{{env.TICKET_NUMBER}}"
      message: `fix: ${input.title}`,
    }),
  // …
});

// Always start from ephemeral-<ticket>, even mid-pipeline,
// and commit straight onto it.
export const applyToTicketBranch = defineStep({
  key: "apply",
  environment: frontend,
  repo: ({ env }) =>
    Repo.readWrite({
      baseBranch: `ephemeral-${env.TICKET_NUMBER}`,
      workBranch: WorkBranch.base(),
    }),
  // …
});
```

**Binding the ticket key.** When the branch is named after the work item instead, take the key as input. The pipeline declares it in its [input](/scarn/guides/pipelines/#input), and the rule that starts the run binds it from `r.workItem.platformKey`:

```typescript
export const fixTicket = defineStep({
  key: "fix-ticket",
  input: z.object({ ticket: z.string() }),
  result: z.object({ summary: z.string() }),
  repo: ({ input, result }) =>
    Repo.readWrite({
      baseBranch: `ephemeral-${input.ticket}`, // "ephemeral-{{input.ticket}}"
      message: `fix(${input.ticket}): ${result.summary}`,
    }),
  // …
});

export default definePipeline({
  key: "fix",
  input: z.object({ ticket: z.string() }),
  start: (run) => fixTicket({ ticket: run.input.ticket }),
  flow: [fixTicket.next(succeed("done"))],
});

// in the automation:
// to: (r) => fix({ ticket: r.workItem.platformKey }).on(r.workItem)
```

`WorkBranch.base()` means "the branch I started from", not "my `baseBranch`". For a step that sets no `baseBranch` mid-pipeline, that's the previous step's branch. So a pipeline whose first step sets `baseBranch` and whose steps all use `WorkBranch.base()` does all its work on that one branch.

**Committing onto the base.** With `WorkBranch.base()`:

- The worker checks out the base as a local branch tracking `origin/<base>`, commits, and pushes with a plain push. It never forces.
- If origin moved during the run, the push is rejected and the run says "origin moved; not forced". The step's `onPushFailure` decides what happens. Nothing rebases or merges.
- A retry starts from the branch's current tip, including anything an earlier attempt pushed.
- The run reports the base as both its `workBranch` and the branch it was created from.
- Submodules still get their own `scarn/<key>-<id>` branch.
- The base must come from the step's `baseBranch` or a previous step's branch. If it came from `SCARN_BASE_WORK_BRANCH`, `baseWorkBranch` or the remote default, the run fails at startup with `SCARN_REPO_BRANCH_INVALID`. To commit onto `main`, set `baseBranch: "main"`.

Two runs that commit onto the same branch at once race, and the loser's push fails. Scarn doesn't prevent this. Give the step a [concurrency limit](#limiting-concurrency), such as `concurrency: { max: 1, waiting: 1 }`, so two of its Tasks on one work item don't run at once. For different steps that commit onto the same branch, give them one [shared group](#sharing-a-limit-between-steps) so they take turns.

**Failures.** A missing branch (`SCARN_REPO_BRANCH_NOT_FOUND`), a template that renders empty or to an invalid name (`SCARN_REPO_BRANCH_INVALID`) or a missing variable (`SCARN_ENVIRONMENT_UNRESOLVED`) fails the run at startup. It never falls back to the next rule. `scarn work --dry-run` renders `baseBranch` when it only uses `{{env.…}}` tokens; otherwise it warns "base branch depends on input; not checked".

#### Exact commits

`Repo.commit(sha)` runs a step on one commit, whatever branch it is on, even none (a pull request's head from a fork, for example):

```typescript
export const test = defineCodeStep({
  key: "test",
  name: "Test",
  inputSchema: z.object({ sha: z.string() }),
  repo: ({ input }) => Repo.commit(input.sha),
  fn: async () => {
    // …
  },
});
```

`sha` is the full commit SHA in lowercase, or a template that renders to one, with the same `{{input.…}}` and `{{env.X}}` tokens as `baseBranch`. No base branch rule applies, and later steps skip a `commit` step as they do a `readOnly` one. A commit that `origin` doesn't have fails the run with `Scarn.CommitNotFound`, which a [`catch`](/scarn/guides/pipelines/#errors-retries-and-timeouts) can handle; anything that isn't a full SHA fails it with `Scarn.RepoBranchInvalid`.

#### `readOnly` is a policy, not a sandbox

`Repo.readOnly()` tells the worker not to publish anything. It does not mount the repository read-only and does not revert edits, so an agent can still write files in its workspace. Those edits live and die with the workspace, which is deleted after the step. The guarantee you can rely on is the observable one: no branch appears on your remote and no `workBranch` is reported for the step.

A read-only step checks out the same base branch a `readWrite` step would be created off. Because it produces no work branch, later steps skip it: they are created off the nearest earlier step that did produce one. See [Base branch](/scarn/guides/workers/#base-branch).

#### Git credentials

By default (`gitCredentials: "auto"`), git inside a step's container can fetch private repositories through the worker: private submodules (`git submodule update --init` in `postCreateCommand`), private git dependencies in a package install, or a `git fetch` from another private repo. This works when the worker has git credentials enabled, which is the default (see [`SCARN_GIT_CREDENTIALS`](/scarn/guides/workers/#git-credentials)), and it works the same way in a [`defineCodeStep()`](#code-steps).

The worker answers git's credential requests with the worker machine's own git credentials, for your repo's host and any hosts listed in [`SCARN_GIT_CREDENTIAL_HOSTS`](/scarn/guides/workers/#git-credentials). Credential helpers already set up in your image or gitconfig are tried first; the worker is the fallback. Unless your dev container's `containerEnv` sets `SSH_AUTH_SOCK`, SSH URLs on those hosts are fetched over HTTPS. Pushing from inside the container is blocked; the worker pushes the work branch itself.

:::caution[The container can see the worker's git credential]
The worker's git credential may be able to push, and anything in the container, the agent included, can read a credential it is given (for example with `git credential fill`). Blocking `git push` guards against accidents, not against an agent that wants to push. Turn it off for a step that doesn't need it:

```typescript
repo: Repo.readOnly({ gitCredentials: "none" }),
```

`Repo.readWrite({ gitCredentials: "none" })` works the same way. A worker owner can turn it off for every step with `SCARN_GIT_CREDENTIALS=off`.
:::

- The container needs `curl` or `wget`. Without either, git fails as it would with no credentials.
- The worker skips it, with one line in the step log, for compose-based dev containers and for a dev container whose `containerEnv` (including `.scarn/.env`) already sets `GIT_CONFIG_COUNT`. The step still runs.
- It has no effect in a `--dry-run`.

### Environment variables

Inline `vars` declares the environment variables a step needs. It accepts a record, or a function of `{ input }` that runs once at definition time against the same input proxy `agentPrompt` uses. Named environments take the same entries as a record only; see [Environments](/scarn/guides/environments/#use-a-named-environment).

```typescript
import { defineStep, Env } from "@scarn/sdk";
import { z } from "zod";

export const accountInvestigation = defineStep({
  key: "account-investigation",
  name: "Account Investigation",
  input: z.object({ accountId: z.string(), tenant: z.string() }),
  environment: {
    vars: ({ input }) => ({
      WAREHOUSE_URL: "https://warehouse.internal",
      ACCOUNT_ID: input.accountId,
      TENANT_API_KEY: Env.value({ value: `${input.tenant}-key`, secret: true }),
      WAREHOUSE_TOKEN: Env.inherit({ secret: true }),
      DB_PASSWORD: Env.inherit({ from: "STAGING_DB_PASSWORD", secret: true }),
      LOG_LEVEL: Env.inherit({ optional: true, default: "info" }),
    }),
  },
  agentPrompt: ({ env }) =>
    `Query ${env.WAREHOUSE_URL} for account ${env.ACCOUNT_ID}.`,
});
```

#### The three forms

| Form                                                             | Source                                                                                  | Stored in the definition | Masked in logs |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------ | -------------- |
| A bare string                                                    | The literal, which may interpolate `input`                                              | The template, plaintext  | No             |
| `Env.value({ value, secret?, applies? })`                        | Same, with an explicit secret flag                                                      | The template, plaintext  | When `secret`  |
| `Env.inherit({ from?, secret?, optional?, default?, applies? })` | The **worker**. The name defaults to the key; `from` reads a differently named variable | The name only            | When `secret`  |

`applies` says which process gets the variable; see [Setup variables](#setup-variables). A bare string always applies to the agent.

`Env.inherit` fails the step before it starts if the variable is missing from the worker, unless it is `optional` (the variable is omitted) or has a `default`. A variable set to an empty string counts as set.

:::note
`Env.inherit` reads from the **worker** — `.scarn/.env` first, then the worker's `process.env` — not from the devcontainer's `containerEnv`. A variable that exists only in `containerEnv` is not visible to it.
:::

#### Precedence

When the same name could come from more than one place, the first match wins:

1. The step's own `value` (a bare string or `Env.value`).
2. The worker's `.scarn/.env` (`inherit`).
3. The worker's `process.env` (`inherit`).
4. The `inherit` `default`.

The step wins over the devcontainer's `containerEnv` as well. A single entry is either a `value` or an `inherit`, so in practice 2–4 apply to `inherit` entries and 1 to everything else.

#### Per-runtime behaviour

Resolution happens once, in the worker, before anything launches. Only injection differs by [runtime](#runtime):

|            | `Runtime.devcontainer()` (container)                             | `Runtime.host()` (host process)                                                                                              |
| ---------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `value`    | Passed to the OpenCode process with `docker exec -e`             | Merged into the OpenCode process's environment                                                                               |
| `inherit`  | The only way a worker value reaches the container                | The host process already inherits the worker's `process.env`; `inherit` adds `.scarn/.env`, preflight, renaming, and masking |
| `secret`   | Masked in logs                                                   | Masked in logs                                                                                                               |
| Code steps | `docker exec -e` on the runner; the function reads `process.env` | Passed to the runner process's environment; the function reads `process.env`                                                 |

Step `vars` also feed MCP `{env:VAR}` substitution (see [Secrets](#secrets)), because OpenCode reads it from its own process environment — this works for the generated `OPENCODE_CONFIG_CONTENT` as well as for config files (verified on OpenCode 2.0.28).

#### Setup variables

By default a variable reaches the agent (or a code step's function) only. `applies` changes that:

| `applies`           | Reaches                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| `"agent"` (default) | The agent or code step process, with `docker exec -e`                                  |
| `"setup"`           | Only the `devcontainer up` process, so your devcontainer's `initializeCommand` sees it |
| `"both"`            | Both                                                                                   |

A setup variable overrides the worker's own variable of the same name for `devcontainer up`. Scarn does not add it to the container's `containerEnv`; if the container needs it too, forward it from `devcontainer.json` with `${localEnv:NAME:default}`.

For example, a repo whose `initializeCommand` clones sub-repositories can let a step that never touches them skip that work:

```typescript
environment: {
  vars: () => ({
    INIT_SUBREPOS: Env.value({ value: "false", applies: "setup" }),
  }),
},
```

```jsonc title=".devcontainer/devcontainer.json"
{
  "initializeCommand": "./scripts/init-subrepos.sh",
  "containerEnv": { "INIT_SUBREPOS": "${localEnv:INIT_SUBREPOS:true}" },
}
```

Here `init-subrepos.sh` reads `INIT_SUBREPOS` on the host, and the `containerEnv` line passes the same value into the container, with `true` when no step sets it.

- `setup` and `both` need a container to set up, so they are rejected on `Runtime.host()`.
- A variable that belongs to an MCP server (see [Missing environment variables](#missing-environment-variables)) is always `agent`: MCP servers run inside the agent.
- Secrets are allowed; a secret setup value is masked in the devcontainer logs.
- A `setup`-only variable is not given to the agent, so `env.NAME` for it renders empty in the prompt.

#### Rules and limits

- Keys must match `/^[A-Z_][A-Z0-9_]*$/`. At most 64 variables per step; each value at most 4096 characters.
- Reserved names are rejected (at push validation and by the server): `SCARN_*`, `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `OPENCODE_CONFIG_CONTENT`, and `npm_config_cache`.
- `Env.inherit` cannot read worker variables whose name starts with `SCARN_` (case-insensitive) — they carry the worker's own credentials. This is rejected by definition validation when you push, by the server with a `422`, and again by the worker.
- A `secret` `value` must contain an `{{input.…}}` token; a static secret would be stored in plaintext. Use `Env.inherit({ secret: true })` instead.
- A `secret` `inherit` cannot carry a `default`, for the same reason.
- A bare static string on a key that looks like a credential (`/SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE/i`) is rejected at definition time. If the value is not actually secret, opt out with `Env.value({ value, unsafeAllowStatic: true })`; the flag is never serialized.

#### Caveats

- **`value` is stored in plaintext**, in the step definition, and is visible in the API and the UI. Anything secret belongs in `Env.inherit`.
- **Inputs are stored in the database.** A secret `value` that interpolates `{{input.…}}` is only as private as that input is.
- **Masking applies to logs only.** Registered secrets are redacted from the shipped log feed; they are not hidden from the agent or from your code. Values shorter than 4 characters (`MIN_MASKABLE_LENGTH`) are never masked.
- **A secret is not isolated from the agent.** The agent process has the variable in its environment and can read or print it.
- **Failure messages are not log-masked.** The code-step runner redacts step env values from its exec error message, but for an AI step, if starting OpenCode in a container fails, the error can include the `-e KEY=VALUE` arguments. This is a known limitation, tracked as a follow-up. It does not apply to code steps, which never start OpenCode. A code step's own stdout/stderr is shipped to the run's live log line by line, masked, but the end of each (up to 64 KB) is also included, unmasked, in its failure message, so avoid printing secrets.
- **Prompts see declared, non-secret keys only.** `env.X` for a secret is a type error, and a raw `{{env.X}}` token for it renders empty. Optional entries without a `default` are typed `string | undefined`.

#### Pulling steps

When writing step definitions, keep inline `runtime` and `vars` inside `environment`, and `repo` at the top level. See the [SDK reference](/scarn/reference/sdk/#stepdefinition-options) for the current authoring shape.

See [Running Workers](/scarn/guides/workers/#step-environment-variables) for how the worker resolves and injects these, and [`Runtime`](/scarn/reference/sdk/#runtime), [`Env`](/scarn/reference/sdk/#env) and [`Repo`](/scarn/reference/sdk/#repo) in the SDK reference.

## Declared errors

A pipeline branches on a step's whole result (`r.result.quality`), so a step declares nothing extra for that. What it does declare is the names of the errors it can fail with, beyond the built-in `Scarn.*` ones:

```typescript
export const investigate = defineStep({
  key: "investigate",
  name: "Investigate",
  agentPrompt: "Investigate the report.",
  result: z.object({ report: z.string() }),
  errors: ["NoAccess"],
});
```

A pipeline's `.retry({ on })` and `.catch(on, …)` may name them; any other name is a type error. See [Errors, retries and timeouts](/scarn/guides/pipelines/#errors-retries-and-timeouts).

## Conversations and turns

Every agent Task talks in a **conversation**: the agent's final message lands there, and a person can reply. A conversation never ends. It holds a series of Tasks, one after another.

By default, a step's Task ends `succeeded` the first time its agent hands over (ends its turn), with `{ summary }`, its final message, unless the step owes findings. A step that needs a back-and-forth with a person declares `turns`:

```typescript
export const grilling = defineStep({
  key: "grilling",
  name: "Grilling",
  agentPrompt: "Settle the decision with a person, round by round.",
  turns: { until: "finished", max: 30 },
});
```

Its Task pauses on each hand-over (`waiting_for_person`), and a reply is its next turn. It ends when:

- the agent calls `scarn-finish-task` (only `turns` Tasks have it) or, for a step with a `result`, submits its findings;
- a person presses **Finish**;
- it fails or is cancelled;
- it hands over more than `max` times, which fails it with `Scarn.MaxTurnsExceeded`. A pipeline node can change `max` with `.settings({ maxTurns })`; on a step without `turns` that's an error.

`Features.grantRequests()` needs `turns`, since only a `turns` Task can pause.

A Task's runs are numbered as attempt _n_ of turn _m_. A retry tries the last turn again; it never restarts the Task.

On a Task's page, a person can:

- **Reply.** If the latest Task is a paused `turns` Task with turns left, the message is its next turn. Otherwise it starts a **follow-up**: a new Task in the same conversation, with the same access, environment and work item, that answers the message and ends. A follow-up has no result schema, never pauses and never advances a pipeline. A message sent while a turn runs waits for it.
- **Retry with steering**, on a pipeline step: reruns the step with the message, as a new visit that continues the same conversation. The pipeline run must have finished or been cancelled first. It cancels a follow-up that's running or waiting.
- **Ask a question about this**: opens a separate conversation about the step's work.
- **Cancel**, **Finish** (a paused `turns` Task without a `result`) and **Retry** (after a failure or a cancel).

## Limiting concurrency

A step can limit how many of its Tasks are live at once. The limit belongs to the step, so it applies however a Task of the step starts: a pipeline step, an automation, a schedule or a standalone Task (from the UI or `POST /tasks`). No caller can remove it, and pipeline nodes can't set `concurrency`.

The Tasks a limit counts form a **concurrency group**. A step's inline `concurrency` is its own group, one per work item by default:

```typescript
export const plan = defineStep({
  key: "plan",
  name: "Plan",
  agentPrompt: "Plan the next tickets.",
  concurrency: { max: 1, waiting: 1 },
});
```

- `max` (an integer, at least 1) is how many Tasks may hold a place in the group. A Task holds its place until it ends (succeeds, fails or is cancelled), including while it waits for the work item's blockers. A paused [`turns`](#conversations-and-turns) Task keeps its place while it waits for a person; a conversation with no live Task holds nothing.
- `waiting` (an integer, 0 or more) is how many more may wait for a place. A waiting Task shows as **Waiting for slot** and has no run yet; its page names the full group and the Tasks holding it. When a Task in the group ends, the oldest waiting Task that fits starts.
- A Task past both limits is dropped: it is never created.
- `per` (`"workItem"`, the default, or `"project"`) says what the group is counted over.

Every version of the step shares its group. A new limit applies to the next Task that arrives or waits; Tasks already holding a place keep it.

### Per work item or per project

A per-work-item group counts the step's Tasks on one work item. In a [pipeline run without a work item](/scarn/guides/pipelines/#runs-without-a-work-item) it counts the step's Tasks in that run instead. It doesn't apply to a Task with neither, such as a scheduled step Task. A project-wide group counts every Task of the step in the project, scheduled Tasks included:

```typescript
// At most two preview deploys in the whole project
export const deployPreview = defineCodeStep({
  key: "deploy-preview",
  concurrency: { per: "project", max: 2, waiting: 10 },
  // ...
});
```

You can change `per` only while no live Task is in the group; publishing otherwise fails with `CONCURRENCY_GROUP_SCOPE_CHANGED`.

### Sharing a limit between steps

`defineConcurrencyGroup`, from `@scarn/sdk/concurrency-groups`, defines a group once by key. Steps that take the handle share it: two steps that commit onto the same branch take turns, and two steps that call one rate-limited API never call it at once.

```typescript
import { defineConcurrencyGroup } from "@scarn/sdk/concurrency-groups";
import { jiraMcp } from "./connectors";

export const branchWriter = defineConcurrencyGroup({
  key: "branch",
  max: 1,
  waiting: 5,
});
export const jira = defineConcurrencyGroup({
  key: "jira",
  per: "project",
  max: 1,
  waiting: 0,
});

// Take turns on a work item's branch
export const proposeFix = defineStep({
  key: "propose-fix",
  concurrency: branchWriter,
  // ...
});

// At most one of its own Tasks per work item, and none while another step holds the branch
export const writeTest = defineStep({
  key: "write-test",
  concurrency: [{ max: 1, waiting: 0 }, branchWriter],
  // ...
});

// Never call Jira at the same time, however it's started
export const jiraSyncNow = jiraMcp.tools.sync.step({
  key: "jira-sync-now",
  concurrency: jira,
});
```

- `key` matches `[a-z0-9][a-z0-9-]*`. `per` defaults to `"workItem"`; `max`, `waiting` and an optional `description` are as above.
- A step's `concurrency` takes an inline limit, a handle, or an array of at most one inline limit and two handles.
- [`scarn pipelines push`](/scarn/reference/cli/#scarn-pipelines-push-project) publishes every group a step or automation uses, exported or not, after environments and before steps. Removing a group from your files doesn't delete it from the server; deleting one through the API while a step or schedule uses it fails with `CONCURRENCY_GROUP_IN_USE`; naming one that doesn't exist fails with `CONCURRENCY_GROUP_NOT_FOUND`.
- A step's own group and a named group with the same key are different groups.

The **Concurrency groups** tab on the _Pipelines & Automations_ page lists every group with its limit, the steps and schedules that use it, and how many Tasks hold it and wait.

### Several groups at once

A Task joins every group its step declares, and a scheduled Task also joins its [schedule's](/scarn/guides/automations/#schedules) groups. A group it has no value for (a per-work-item group, for a Task with neither a work item nor a pipeline run) doesn't apply. The Task starts only when every group it's in has room:

| Task                                    | Groups it joins                                                 |
| --------------------------------------- | --------------------------------------------------------------- |
| `plan` on a work item                   | `plan` on the work item                                         |
| `write-test` on a work item             | `write-test` and `branch`, both on the work item                |
| `plan` in a run without a work item     | `plan` in that run                                              |
| `deploy-preview`, any work item or none | `deploy-preview` across the project                             |
| `jira-sync-now`, any work item or none  | `jira`                                                          |
| A tick of a schedule with `jira`        | the schedule's own group and `jira`                             |
| A prompt Task                           | none                                                            |
| A chat                                  | the groups its [chat defaults](/scarn/how-to/chats/#limits) set |

When any group is full with no room to wait, the Task is dropped. Otherwise, if any group is full, it waits, holding a place in none of them until all have room. A Task waiting on two busy groups can be passed by a later Task that fits.

### When a group is full

A dropped Task is reported where it was started:

- `POST /tasks` responds `409 Scarn.ConcurrencyGroupFull`: `meta.group` (`{ kind, name, scope }`) names the full group, and `meta.heldBy` lists the Tasks holding it.
- An automation skips the step, and its activity line names the full group, such as `skipped: concurrency group full (named group jira)`.
- A schedule records the run as a skip; Run now answers 409.
- A pipeline step fails with `Scarn.ConcurrencyGroupFull`, which `.catch` can handle. See [Errors, retries and timeouts](/scarn/guides/pipelines/#errors-retries-and-timeouts).

Retries and later turns are more runs of a Task that already holds its places, so the groups don't see them. A reply that starts a [follow-up](#conversations-and-turns) joins the groups of the Task it follows; if one is full, the reply is refused with `409 Scarn.ConcurrencyGroupFull`, naming the Tasks holding it ("Grilling #412 is running and Plan #415 is waiting in plan on SCARN-88. Try again when one of them ends."), and nothing is sent. Retrying an ended Task by hand takes a place in every group again, or fails with 409 if one is full. A rerun starts a new Task, which joins its groups like any other. Prompt Tasks (no step) and steps without `concurrency` have no limit. Chats take their limits from the project's [chat defaults](/scarn/how-to/chats/#limits).

## Connectors

Steps can be given MCP (Model Context Protocol) servers, which give the agent tools such as database access, browser automation or your own APIs. Each server is a **connector**, defined once with `defineConnector` from `@scarn/sdk/connectors`, together with what serves it, how it signs in, the values it reads and its health checks. A step mounts it under `connectors`. The `connectors` key is the name the step runs the server under: a connector mounted as `postgres` exposes its tools as `postgres_<tool>`, and only the step's agent may call them. To call one tool as a step of its own, with no agent, see [MCP tool steps](/scarn/guides/mcp-tool-steps/). Every field is in the [SDK reference](/scarn/reference/sdk/#defineconnector).

A connector's `backend` says what serves it:

| `backend`                  | The server                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `Mcp.ref(name)`            | One your repository already defines. See [Referencing a server from your repository](#referencing-a-server-from-your-repository) |
| `Mcp.local(command, opts)` | Launched as a subprocess. See [Local servers](#local-servers)                                                                    |
| `Mcp.remote(url, opts)`    | Reached over HTTP. See [Remote servers](#remote-servers)                                                                         |
| `Http.api(...)`            | A REST API the relay serves as MCP tools. See [HTTP APIs](/scarn/connections/http-apis/)                                         |

```typescript
// connectors.ts
import { defineConnector, Mcp } from "@scarn/sdk/connectors";

export const postgres = defineConnector({
  id: "postgres",
  label: "Postgres",
  description: "Query the application database read-only.",
  backend: Mcp.ref("postgres"),
  healthChecks: {
    listSchemas: { tool: "list_schemas" },
    listTables: {
      tool: "list_tables",
      args: { schema: "public" },
      enabled: false,
    },
  },
});
```

```typescript
import { defineStep } from "@scarn/sdk/steps";
import { postgres } from "./connectors";

export const triage = defineStep({
  key: "triage",
  name: "Triage",
  agentPrompt: "Find the rows behind this report.",
  connectors: { postgres },
});
```

Push sends every connector you define to Scarn as a [project connector](/scarn/reference/connectors/#project-connectors). The `id` must not be a catalog connector's id, such as `github-mcp` or `notion`; mount the catalog's own connector instead. Only catalog connectors may declare `events` (push fails with `CONNECTOR_EVENTS_UNSUPPORTED`) or sign in with `Auth.githubApp()` (`PROJECT_CONNECTOR_AUTH_UNSUPPORTED`).

A compiled check is named `<connectorsKey>.<checkName>` (`postgres.listSchemas`). Checks on the same server run one at a time, as if they shared `serialGroup: <connectorsKey>`; give one an explicit `serialGroup` to change that. Different servers still run in parallel. `enabled: false` defines a check that only runs on steps that call `.enableCheck()`. A step that shouldn't run a server doesn't mount it.

### Referencing a server from your repository

`Mcp.ref` uses a server your repository already defines, by name, without repeating its definition. Mounting it under a different key aliases it:

```typescript
defineStep({
  // ...
  connectors: { db: postgres },
});
```

The worker resolves each ref just before it launches the step, on the machine running `scarn work`, from files in the step's checkout only. Your global OpenCode config is never used. The first file that defines the name wins:

1. `.opencode/opencode.json`
2. `.opencode/opencode.jsonc`
3. `opencode.json`
4. `opencode.jsonc`
5. `.mcp.json` (Claude Code)
6. `.cursor/mcp.json`
7. `.vscode/mcp.json`
8. `.codex/config.toml`

Each definition is converted to OpenCode's shape. OpenCode configs may use the v2 `mcp.servers.<name>` shape or the v1 `mcp.<name>` shape. `${VAR}` and `${env:VAR}` become `{env:VAR}`, and every such variable is required on the worker (see [Secrets](#secrets)). A relative `cwd` is resolved against the agent's workspace. The `timeout`, `codemode` and `protocol` given to `Mcp.ref` are applied on top of the resolved definition. `Mcp.ref` takes no `environment` or `headers`. These definitions can't be used:

- a `.vscode/mcp.json` server that reads an `${input:…}` prompt
- a server using an editor variable such as `${workspaceFolder}`
- a server with a literal credential in its command or URL

A literal credential in `env` or `headers` is dropped from the definition.

A `Runtime.host()` step resolves refs from its repository checkout; the referenced command must be available on the worker host.

Push does not check that a ref exists, because the server can't see your machine. A ref that matches nothing fails the step before launch with an error that lists every file searched.

### Local servers

A server your repository doesn't define is written with `Mcp.local` or `Mcp.remote`. `Mcp.local` launches it as a subprocess; write each value it reads inline with [`Env`](/scarn/reference/sdk/#env):

```typescript
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import { Env } from "@scarn/sdk/steps";

export const warehouse = defineConnector({
  id: "warehouse",
  label: "Warehouse",
  description: "Query the analytics warehouse.",
  backend: Mcp.local(["uvx", "postgres-mcp", "--access-mode=restricted"], {
    environment: { DATABASE_URI: Env.secret("WAREHOUSE_URL") },
  }),
  healthChecks: { listSchemas: { tool: "list_schemas" } },
});
```

`command` is the executable plus its arguments; there is no separate `args`. It must be resolvable where the step runs: inside the devcontainer for a `Runtime.devcontainer()` step, on the worker host for a `Runtime.host()` step. A local server can't have `auth`: put its credentials in `environment`.

### Remote servers

`Mcp.remote` reaches a server over HTTP. When the service has its own sign-in, give it `auth`, so people connect it once in Settings → Connections and the relay adds the credentials to each call:

```typescript
import { Auth, defineConnector, Mcp } from "@scarn/sdk/connectors";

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
```

Without `auth`, send the credential as a header built with `Env.template` or `Env.basic`. A connector with `auth` can't also set `headers`.

```typescript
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

### Variables in connectors

`environment` and `headers` take only literals and `Env.*` values; a raw `{env:VAR}` string is rejected. Every `Env.*` value becomes a **required** worker variable for that connector, unless it is `Env.inherit({ optional: true })`. The worker resolves it before launch: an `Env.secret` from `.scarn/.env`, then the project secret; an `Env.inherit` from `.scarn/.env`, then its own `process.env`. If a required one is missing, the step fails before launch, even on a `Runtime.devcontainer()` step whose container would have set it. The [SDK reference](/scarn/reference/sdk/#mcp-and-http) lists what each value accepts and the variable name it compiles to.

### Credentials at run time

A connector with `auth` gets its credentials for each run in this order:

| Order | Source                 | When                                                                                                                                                                                                        |
| ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | The machine's own key  | The first `Auth.apiKey` method, in `auth` order, whose every field's `env` is set in the worker's `.scarn/.env` or environment. The worker calls the server directly, without the relay. Not for `Http.api` |
| 2     | The project connection | The connection named by the connector's `id`, through the relay                                                                                                                                             |
| 3     | None                   | The run fails before launch with `MANAGED_CONNECTION_NOT_READY`, naming both fixes                                                                                                                          |

`scarn work --dry-run` prints which one each connector will use, for example `Credentials for tracker: machine key (token, from TRACKER_TOKEN)`, `Credentials for tracker: project connection (tracker)`, or `Credentials for tracker: missing; set TRACKER_TOKEN in .scarn/.env, or connect "tracker" in Settings → Connections`.

### Reusing a connector across steps

Define each connector once and mount it on every step that uses it. Each step adjusts it with builder methods, so the checks and variables can't drift between copies.

```typescript
export const explain = defineStep({
  key: "explain",
  name: "Explain",
  agentPrompt: "Explain the data problem.",
  connectors: {
    db: postgres
      .enableCheck("listTables")
      .overrideCheck("listSchemas", { timeoutSeconds: 30, severity: "warn" }),
  },
});
```

#### The builder

Every method returns a new connector and leaves the one it was called on unchanged, so any number of steps can chain off one definition.

| Method                        | Effect                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.overrideCheck(name, patch)` | Changes `tool`, `args`, `timeoutSeconds`, `severity` or `serialGroup`. `args` is replaced whole, not merged; later patches of the same field win |
| `.disableCheck(name)`         | Turns a check off. A disabled check stays off whatever `overrideCheck` does, in either order                                                     |
| `.enableCheck(name)`          | Turns a check on. Between `enableCheck` and `disableCheck`, the last call wins                                                                   |
| `.addCheck(name, check)`      | Adds a check for this step. The name must be new                                                                                                 |
| `.disableAllChecks()`         | Turns off every check defined so far; a later `enableCheck` or `addCheck` turns one back on                                                      |

An unknown check name throws.

#### Severity

Severity belongs to each check, not to the connector. A check is `required` unless it sets `severity: "warn"`, either in `defineConnector`'s `healthChecks` or for one step with `.overrideCheck(name, { severity: "warn" })`. A failed `warn` check is reported, and the step still runs with the server.

#### Missing environment variables

The worker checks a connector's variables before it launches the step. A required variable that is missing fails the step before launch, naming the variable and the connector. An `Env.inherit({ optional: true })` value is passed when set and otherwise left out, without an error. A check's severity doesn't change this.

A step's own agent variable entry with the same name wins over the connector's, whether declared in inline [`environment.vars`](#environment-variables) or a [named environment](/scarn/guides/environments/). Connector declarations are merged at launch even for named environments. Two connectors that need the same variable share one entry; required and secret declarations win when they disagree.

:::note[Code steps in the same file]
A step file that also exports a [`defineCodeStep`](#code-steps) must keep its connectors in that file. The code-step container can't resolve an extensionless relative import such as `./connectors`, so share definitions across files only between files with no code steps.
:::

### Servers a step doesn't list are turned off

A step runs with only the servers in its `connectors`. Every other server defined in the files above is passed to OpenCode with `disabled: true`, including servers in `.opencode/opencode.json` that OpenCode would otherwise load on its own. With an alias (`connectors: { db: postgres }`), the server runs as `db` only.

### Secrets

Never put a secret value directly in a step definition — it's pushed to the
server and rendered in the UI. Read it with an `Env.*` value in a connector's
`environment` or `headers` instead, as shown above, and prefer `auth` for a
remote server's sign-in.

Write a credential as `Env.secret("NAME")`: the
[project secret](/scarn/guides/secrets/) `NAME`, which the worker takes from
its own `.scarn/.env` when set there and otherwise from Scarn, if the secret is
marked **Can be sent to workers**; see
[Sending values to workers](/scarn/guides/secrets/#sending-values-to-workers).
Write `Env.inherit({ secret: true })` only for a value each machine sets
itself. Either is masked in logs and never added to the prompt's `env`. A
variable the step declares in [`environment.vars`](#environment-variables) is
also visible to the server, and wins over the connector's own entry.

`.scarn/.env` is a plain dotenv file at your repository root that you create
and manage yourself; Scarn never writes it and never uploads it. Commit
`.scarn/.env.example` (variable names only, no values) so teammates know what
to set, and make sure `.scarn/.env` itself stays out of version control.

If a `pipeline-designer` session (see the [Quickstart](/scarn/getting-started/quickstart/))
adds a connector that needs a secret, it writes the variable name to
`.scarn/.env.example` for you and tells you which ones to fill in — it never
asks for or writes the real value.

### Tools already available to every step

Custom tools in `.opencode/tools/` at the repository root load for every
devcontainer step automatically. MCP servers don't: a step gets only the
connectors it lists, so a server your repository already defines is pulled in
with an [`Mcp.ref`](#referencing-a-server-from-your-repository), not repeated.

## Health checks

Health checks are real calls Scarn forces against the launched environment **before the agent is prompted**. A broken tool fails the step immediately instead of quietly wasting an agent turn discovering it.

A check on an MCP tool is declared on its connector, in `defineConnector`'s `healthChecks` (see [Connectors](#connectors)); every step that mounts the server gets it. A step's own `healthChecks` holds everything else: `cli` checks, which run a command, and `tool` checks on plugin, standalone and built-in tools. It runs after the server checks.

```typescript
const playwright = defineConnector({
  id: "browser",
  label: "Browser",
  description: "Drive a headless browser.",
  backend: Mcp.local(["npx", "-y", "@playwright/mcp@0.0.68", "--headless"]),
  healthChecks: {
    navigate: { tool: "browser_navigate", args: { url: "about:blank" } },
  },
});

export const browserStep = defineStep({
  key: "browser-repro",
  name: "Browser Repro",
  connectors: { playwright },
  healthChecks: [
    {
      kind: "cli",
      command: ["npx", "--no-install", "playwright", "--version"],
      severity: "warn",
    },
  ],
  agentPrompt: "Reproduce the reported bug.",
});
```

A `tool` check's `tool` is a flat plugin/standalone/built-in tool id. A step's `healthChecks` doesn't accept `mcp`; on a connector's check, `tool` is the bare tool name, resolved to `<connectorsKey>_<tool>` at runtime (OpenCode's MCP tool-naming convention).

Checks run after the [MCP startup gate](/scarn/guides/environments/#startup-gate): every server in the step's `connectors` must report `connected` within 60 seconds first, or the run fails with `SCARN_CONNECTOR_UNAVAILABLE`. A check doesn't wait for a server the step doesn't list in `connectors`.

| Field            | Type                      | Required | Description                                                                                                                                   |
| ---------------- | ------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`           | `"tool" \| "cli"`         | No       | `"tool"` (default) calls a tool; `"cli"` runs a command                                                                                       |
| `tool`           | `string`                  | `tool`   | Tool id to call                                                                                                                               |
| `args`           | `Record<string, unknown>` | No       | Arguments passed to the tool call (`tool` only)                                                                                               |
| `command`        | `string[]`                | `cli`    | Executable plus arguments, run through OpenCode's `bash` tool in the step's environment                                                       |
| `expectExitCode` | `number`                  | No       | Exit code that counts as passing (`cli` only). Defaults to `0`                                                                                |
| `name`           | `string`                  | No       | Human-readable label shown in logs/UI. Defaults to the resolved tool id                                                                       |
| `severity`       | `"required" \| "warn"`    | No       | `"required"` (default) fails the step immediately if the check fails; `"warn"` is advisory — reported but never fails the step                |
| `timeoutSeconds` | `number`                  | No       | Seconds to wait for the forced call before failing it as a timeout. Fractions allowed; must be above `0` and at most `3600`. Defaults to `15` |
| `serialGroup`    | `string`                  | No       | Checks sharing the same value run one at a time, in declaration order. See [Running checks in parallel](#running-checks-in-parallel)          |

### Running checks in parallel

By default, every declared check runs in its own parallel lane — a step with several health checks isn't slowed down by running them one after another. `required` checks all run before any `warn` check, and the first `required` failure stops every check that hasn't started yet (a check already in flight still finishes and reports its real outcome).

Give two or more checks the same `serialGroup` value to force them to run one at a time, in declaration order, when they contend over the same underlying resource. Checks on one connector already share a `serialGroup` (its `connectors` key); set it explicitly to serialize across servers, or across a step's own checks:

```typescript
healthChecks: [
  { kind: "cli", command: ["npx", "--no-install", "vitest", "--version"], serialGroup: "npx" },
  { kind: "cli", command: ["npx", "--no-install", "playwright", "--version"], serialGroup: "npx" },
],
```

:::caution
No secrets in `args`. Health check arguments are persisted in the database, returned by the API, and rendered in the UI, with no interpolation mechanism. Put a secret in the MCP server's `environment`/`headers` instead, referenced as `{env:VAR}` — see [Secrets](#secrets).
:::

## Plugins

Steps don't declare OpenCode plugins. Add plugins to `.opencode/opencode.json` in your repo: the OpenCode that runs each step loads that file, so every step that runs against the repo gets them.

```json title=".opencode/opencode.json"
{
  "plugins": [
    "opencode-wakatime",
    { "package": "@my-org/opencode-plugin", "options": { "region": "us" } }
  ]
}
```

## Features

`features` adds built-in **feature plugins** to a step. Each feature extends the step's `result` schema and injects supporting text into the prompt — so you get a consistent, typed convention without hand-writing the schema and instructions yourself.

```typescript
import { defineStep, Features } from "@scarn/sdk/steps";

export const reproStep = defineStep({
  key: "browser-reproduction",
  name: "Browser Reproduction",
  agentPrompt: "Reproduce the reported bug.",
  result: z.object({ reproduced: z.boolean() }),
  features: [Features.notifications()],
});
```

### `Features.notifications()`

Adds an optional `$scarn_notifications_v1` array to the result, plus prompt text instructing the agent how to surface messages for humans. Use it whenever a step may need to escalate a question, report a block, or flag a warning.

Each notification item has:

| Field               | Type                                                                                | Required | Description                                                         |
| ------------------- | ----------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------- |
| `kind`              | `"feedback_request" \| "status_update" \| "blocked" \| "result_ready" \| "warning"` | Yes      | The kind of notification                                            |
| `title`             | `string`                                                                            | Yes      | Short, human-readable title                                         |
| `body`              | `string`                                                                            | Yes      | Notification details                                                |
| `priority`          | `"low" \| "normal" \| "high" \| "urgent"`                                           | Yes      | How important the notification is                                   |
| `suggestedChannels` | `("in_app" \| "work_item_platform_comment")[]`                                      | No       | In-app is always delivered; a comment draft waits for approval      |
| `payload`           | `Record<string, unknown>`                                                           | No       | Kind-specific data. For `feedback_request`: `{ category, urgency }` |

### `Features.feedbackRequests()`

A real specialization of `Features.notifications()`, not an alias — it narrows every emitted item to `kind: "feedback_request"` (in both the pushed JSON Schema and the prompt section), in the same `$scarn_notifications_v1` array. Use it when a step's primary escalation path is asking the project team clarifying questions.

### `Features.workItems.*`

Each `Features.workItems.*` feature grants the step's Tasks one action on a work item, and adds a prompt section naming the tool the agent uses for it. `scope: "self"` is the Task's own work item; `scope: "children"` is its child work items. `read` also takes `scope: "project"`, which covers every work item in the project (its parent, siblings and anything else). Every Task can read its own work item without a grant. A Task with no work item, such as a step in a [run without one](/scarn/guides/pipelines/#runs-without-a-work-item), gets only its `project` grants. Attach each action and scope at most once (per `keyPrefix`, for `create` and `update` on `project`). Code steps use `read`, `create` and `update` on `project` through [`context.workItems`](#writing-work-items-from-a-code-step) instead of tools.

| Feature                                                    | The agent may                                  | Tool                              |
| ---------------------------------------------------------- | ---------------------------------------------- | --------------------------------- |
| `Features.workItems.read({ scope })`                       | Read the work item                             | `scarn-get-work-item`             |
| `Features.workItems.update({ scope })`                     | Replace its description                        | `scarn-set-work-item-description` |
| `Features.workItems.comment({ scope })`                    | Comment on it                                  | `scarn-comment-on-work-item`      |
| `Features.workItems.label({ scope, labels })`              | Add or remove the listed labels, and no others | `scarn-label-work-item`           |
| `Features.workItems.block({ scope })`                      | Mark it as blocked                             | `scarn-block-work-item`           |
| `Features.workItems.close({ scope })`                      | Close it                                       | `scarn-close-work-item`           |
| `Features.workItems.create({ scope: "children", labels })` | Create child work items with the listed labels | `scarn-create-work-item`          |
| `Features.workItems.create({ scope: "project", labels })`  | Create top-level work items in the project     | `scarn-create-work-item`          |

A child work item exists as soon as `scarn-create-work-item` returns, and stays even if the Task fails later. Its `blockedBy` can only name work items that already exist (the Task's own work item or its children), so the agent creates blockers before the items they block. A Task creates at most 10 child work items, counted across its retries, and a work item has at most 50 open children. The other changes (label, block, description, comment, close) apply when the Task succeeds.

For `label` and `create`, the prompt section lists the allowed labels, so the prompt doesn't need to. Keep the labels in one `const` when an automation routes on them too:

```typescript
const LABELS = ["wayfinder:research", "wayfinder:task"] as const;

export const plan = defineStep({
  key: "plan",
  name: "Plan",
  agentPrompt: "Chart the map and create the next child work items.",
  features: [
    Features.workItems.read({ scope: "self" }),
    Features.workItems.update({ scope: "self" }),
    Features.workItems.create({ scope: "children", labels: LABELS }),
    Features.workItems.close({ scope: "self" }),
  ],
});
```

### `Features.grantRequests()`

Lets the step's Tasks ask a person for more access while they run. The agent gets a `scarn-request-access` tool: it names the `Features.workItems.*` grants it needs and why, then hands over. A person approves all, some or none of them, and the Task continues with the approved grants and is told about its new tools. Approved grants belong to that Task, kept across its retries; they never change the step. It adds nothing to the result or the prompt.

```typescript
turns: { until: "finished", max: 5 },
features: [Features.workItems.read({ scope: "self" }), Features.grantRequests()],
```

A request pauses the Task until a person decides, and only a step with `turns` can pause, so the step needs `turns: { until: "finished", max: N }`. Without it, `defineStep` throws and the server refuses the push. Each request uses one of the Task's turns.

Only an agent step's Tasks on a Scarn work item that a person started get the tool; a scheduled or automation-started Task doesn't, since nobody may be watching. A code or MCP tool step refuses the feature. Prompt Tasks don't have it: they end when the agent hands over. See [Let an agent ask for access](/scarn/how-to/let-an-agent-ask-for-access/).

### Building notifications at runtime — `Notify`

`Features.notifications()` wires the schema for you, but composing a well-formed `NotificationItem` by hand still requires knowing the exact field names and the `$scarn_notifications_v1` key. `Notify` is a separate, flat namespace of builder functions for constructing a notification result value directly — most useful in a [code step](#code-steps), where there's no agent to follow the prompt instructions. It's deliberately separate from `Features`: `Features.*` is only ever something you attach via `features: [...]`; `Notify.*` is only ever something you call to build a value.

```typescript
Notify.inApp(title, body, priority, options?);
```

Returns `{ $scarn_notifications_v1: [item] }` — return it directly if the notification is the step's whole result, or spread it into a larger result object. `options` accepts `kind` (defaults to `"status_update"`) and `payload`.

`inApp` is the only channel with dedicated sugar, because it's the only channel delivered without a human in the loop. In-app is always delivered; a `work_item_platform_comment` draft waits for approval: a human reviews the exact text and approves it before it is posted to the work item on Jira, GitHub or Bitbucket (see [Attaching artifacts to comments](#attaching-artifacts-to-comments) for showing files in it). To request a comment draft, use `Notify.create({ ..., suggestedChannels: ["work_item_platform_comment"] })` directly.

`Notify.feedbackRequest(question, category, urgency)` is the value-builder counterpart to `Features.feedbackRequests()`. `Notify.merge(...)` combines fragments from more than one `Notify.*` call into a single result.

```typescript
import { defineCodeStep, Features, Notify } from "@scarn/sdk/steps";

export const notifyBlocked = defineCodeStep({
  key: "notify-blocked",
  name: "Notify Blocked",
  features: [Features.notifications()],
  fn: () =>
    Notify.inApp(
      "Build failed",
      "The build failed after 3 retries — needs a human look.",
      "high",
    ),
});
```

## Attaching artifacts to comments

A step can produce files, such as a screen recording or a screenshot, and a work item comment can show them. It can also produce a [bundle](#declaring-a-bundle-field), a folder such as an HTML report, which a comment links to. There are two kinds of artifact:

- **Declared** artifacts are fields in the step's result schema, built with `z.artifact(...)`. They have a known name, can drive routing, and can be embedded by reference.
- **Undeclared** artifacts are any other files the step leaves in `scarn.artifactsDir`. They are uploaded too, and a comment can only point at them by file name or glob.

### Declaring an artifact field

Import `z` from the SDK rather than from `zod`. It is the whole of Zod plus `z.artifact`:

```typescript
import { ArtifactTypes, defineStep, z } from "@scarn/sdk/steps";

export const reproduce = defineStep({
  key: "reproduce",
  name: "Reproduce",
  result: z.object({
    reproduced: z.boolean(),
    reproVideo: z
      .artifact({ accept: [...ArtifactTypes.video, ".gif"] })
      .nullable()
      .describe("Screen recording of the reported failure"),
  }),
  agentPrompt: `Reproduce the bug and record it. Submit the recording with
scarn-submit-artifact using field "reproVideo".`,
});
```

`accept` lists the file extensions the field takes, lower-case with a leading dot (`".mp4"`, not `"mp4"` or `".MP4"`); a wrong entry throws when the step is defined. Leave it out to accept any file. `ArtifactTypes.video` is `.mp4 .webm .mov` and `ArtifactTypes.image` is `.png .jpg .jpeg .gif .svg`.

An artifact field can't sit inside an array.

### Declaring a bundle field

A **bundle** is a folder with an entry page, such as an HTML bug report with its screenshots and videos, or a built prototype. Declare one with `z.artifact.bundle(...)`:

```typescript
export const reproduceBug = defineStep({
  key: "reproduce-bug",
  name: "Reproduce Bug",
  result: z.object({
    summary: z.string(),
    report: z.artifact.bundle({ share: true }),
  }),
  agentPrompt: `Write an HTML report in out/report/ and submit the folder with
scarn-submit-artifact using field "report".`,
});
```

| Option  | Default        | Meaning                                                                                        |
| ------- | -------------- | ---------------------------------------------------------------------------------------------- |
| `entry` | `"index.html"` | The page a link opens, relative to the folder. It must end in `.html`.                         |
| `share` | `false`        | Share the bundle by link as soon as it is uploaded. See [Sharing a bundle](#sharing-a-bundle). |

A bundle field can't sit inside an array; that is an error when the step is defined. An older worker or plugin that doesn't know bundle fields refuses the step with "this step needs a newer Scarn worker". Update the CLI on the machine that runs the worker.

To build a bundle that works when it is opened from a link, see [Building shareable HTML bundles](/scarn/guides/artifact-bundles/).

### Submitting the file from an agent step

The agent calls the `scarn-submit-artifact` tool with `{ path, field?, name?, entry? }`. The tool copies the file or folder into the step's artifacts at once, so later edits don't change what was submitted:

- With `field`, the file fills that declared field and is stored as `<field><ext>`, for example `reproVideo.mp4`. Submitting again replaces the earlier file.
- With `field` naming a bundle field, `path` must be a folder that holds the field's entry page. It is stored as `<field>/`. The entry comes from the field, so `entry` is refused.
- With only `name`, a file becomes an undeclared artifact under that name.
- A folder without `field` becomes an **undeclared bundle**, stored as `<name>/`. `name` defaults to the folder's name and `entry` to `index.html`. This works in any Task, including chat and ad hoc Tasks.

A bundle is refused when its entry page is missing, when it is empty, when a symlink points outside the folder, or when it is over the limits:

| Limit          | Value   |
| -------------- | ------- |
| Files          | 1,000   |
| Size of a file | 100 MiB |
| Total size     | 250 MiB |

Each file also counts against the project's storage, like any other artifact. A self-hosted server can set its own limits with `ARTIFACT_BUNDLE_MAX_FILES`, `ARTIFACT_BUNDLE_MAX_FILE_BYTES` and `ARTIFACT_BUNDLE_MAX_BYTES`. The submit tool always checks the defaults above, so raising a server limit doesn't let an agent submit a bigger bundle.

When the agent writes its findings, Scarn fills in the artifact fields itself. The agent must not write artifact values into its findings. A nullable field that was never submitted is set to `null`. A non-nullable field that was never submitted is rejected, and the agent is asked to submit the file.

Files written straight into `scarn.artifactsDir` are still uploaded, but only as undeclared artifacts.

### Returning a file from a code step

A code step's `fn` gets a second argument, `{ artifactsDir }`, the absolute path of its artifacts folder. Write the file there and return `Artifact.path(...)` with its path relative to that folder:

```typescript
import {
  Artifact,
  ArtifactTypes,
  defineCodeStep,
  z,
} from "@scarn/sdk/steps";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export const renderChart = defineCodeStep({
  key: "render-chart",
  name: "Render Chart",
  resultSchema: z.object({
    chart: z.artifact({ accept: ArtifactTypes.image }),
  }),
  fn: async (_input, { artifactsDir }) => {
    await writeFile(join(artifactsDir, "chart.png"), await drawChart());
    return { chart: Artifact.path("chart.png") };
  },
});
```

The worker checks every returned path: it must stay inside the folder, exist, be non-empty and have an accepted extension.

To fill a bundle field, write a folder under `artifactsDir` and return `Artifact.path(...)` with the folder's path. The folder must hold the field's entry page. A folder returned for a file field, or a file for a bundle field, is an error. Code steps can't create undeclared bundles.

```typescript
fn: async (_input, { artifactsDir }) => {
  await writeReport(join(artifactsDir, "report")); // writes report/index.html
  return { report: Artifact.path("report") };
},
```

### Sharing a bundle

A bundle is private until it is shared. A **share link** lets anyone with the link open the bundle in a browser, with no Scarn account. There are two ways to share:

- **From the step definition.** A bundle field declared with `share: true` is shared as soon as it has uploaded. Only a step definition can turn this on, and only project admins can push step definitions. An agent can't share a bundle, and undeclared bundles are never shared automatically.
- **By hand.** On the run's artifact list, or on the bundle's page, click **Share**. You need write access to the project.

The share panel shows the link with a copy button and the warning "Anyone with this link can view this bundle. It expires on <date>." **Revoke link** turns the link off at once. Project settings list every active share link, and you can revoke them there too.

- A share link expires with the bundle, after 30 days. Sharing doesn't extend it. An expired link shows a "Link expired" page; a revoked or unknown link shows "Link not available".
- Sharing is explicit even in public projects. People who aren't project members can open a bundle only through a share link.
- The bundle page also previews the bundle for project members, whether or not it is shared.

Share links are served from a separate content address. A self-hosted server needs a second hostname for it (see [Configuration](/scarn/self-hosting/quickstart/#configuration)). Without one, bundles still upload and download, but they can't be previewed or shared, and the bundle page says so.

### Embedding and linking in a comment

`Artifact.embed(target, { caption })` and `Artifact.link(target, { label })` return a marker string that you put in a notification `body` or in a step prompt:

| Target                     | Marker                                               | If the file is missing               |
| -------------------------- | ---------------------------------------------------- | ------------------------------------ |
| `{ step, path }`           | `![caption](artifact:signal/<stepKey>/<resultPath>)` | Required: the comment is not drafted |
| A file name or glob string | `[label](artifact:<glob>)`                           | Optional: the marker is removed      |

```typescript
Notify.create({
  kind: "status_update",
  title: "Reproduced",
  body: `Steps to reproduce:\n\n1. ...\n\n${Artifact.embed(
    { step: reproduce, path: "reproVideo" },
    { caption: "Recording of the failure" },
  )}`,
  priority: "normal",
  suggestedChannels: ["work_item_platform_comment"],
});
```

Rules for markers:

- Put each marker in its own paragraph. A marker inside other text gets a warning and is shown as a link.
- Don't refer to the artifact in the text around the marker ("see the video below"). The marker may be removed, and the text would then point at nothing.
- When a glob matches several files, the newest one is used.
- Embedding a step that isn't in the pipeline is an error. Embedding a field whose `accept` has no extension the platforms can embed is a warning.

Scarn checks the markers in step prompts when you push.

#### Linking a bundle

A bundle can only be linked, never embedded. `Artifact.embed` on a bundle field is an error when the step is defined.

```typescript
Artifact.link({ step: reproduceBug, path: "report" }, { label: "Full report" });
```

To link an undeclared bundle, use a path marker with its name and a trailing slash: `Artifact.link("prototype/", { label: "Prototype" })`, which writes `[Prototype](artifact:prototype/)`. A `![...]` marker that matches a bundle is shown as a link.

The link goes to the bundle's share link when it is shared, so anyone on the issue can open it. Otherwise it goes to the bundle's page in Scarn, which only project members can open.

### When the file is missing

When the comment is drafted, each marker is resolved. A **field marker** (`{ step, path }`) whose artifact is unavailable means no draft is created for that comment (suppression reason `artifact_unavailable`). An unavailable **path marker** is removed along with its paragraph, and the rest of the comment is kept.

Scarn records why a declared file is unavailable as `unavailableReason`:

| Value                  | Meaning                                                      |
| ---------------------- | ------------------------------------------------------------ |
| `not_reported`         | The field was `null` or never filled                         |
| `wrong_extension`      | The file's extension isn't in `accept`                       |
| `upload_failed:<code>` | The file was found but failed to upload, with the error code |
| `not_found`            | No uploaded file matches the field                           |

### Routing on whether the file exists

A pipeline sees an artifact field as its value or `null`. Branch on it with `exists`, which is true when the value is present and not null:

```typescript
reproduce.next({
  routes: [
    {
      when: (r) => exists(r.result.reproVideo),
      to: (r) => reportReproduction({ reproduce: r.result }),
    },
  ],
  otherwise: (r) => failingTest({ reproduce: r.result }),
}),
```

:::tip
Make optional recordings `.nullable()` and branch on `exists`. The comment that embeds the recording is then only drafted when there is a recording to show, and runs without one take another path instead of producing a suppressed draft.
:::

### Reviewing the draft

A comment with markers is still a draft that a human approves. Under the draft's editor, **Preview** shows each embedded file inline (a video player or an image) and each link marker as a link. A marker you add while editing shows "Not checked yet — approve to check this file".

- **Left out** lists the optional markers that were removed when the draft was created, with the reason for each, for example "no saved file matched".
- When a required file was missing, there is no draft to review. The notification shows **Comment not drafted** with the reason, such as "the upload failed (storage limit reached)", and a link to the step.

### Approval

On approval every marker is resolved again, including markers you added. If any artifact has since become unavailable (for example, it expired after 30 days or was deleted), approval fails with `artifact_unavailable`. Nothing is posted, and a banner names each unavailable marker. Remove those markers and approve again, or reject the draft.

Retrying a failed approval never uploads a file twice: Scarn records each file it has already uploaded and reuses it.

### What each platform shows

| Platform   | Embedded                        | Otherwise                 |
| ---------- | ------------------------------- | ------------------------- |
| Jira Cloud | `.png`, `.gif`, `.mp4`, `.webm` | Link to the file in Scarn |
| GitHub     | Nothing in v1                   | Link to the file in Scarn |
| Bitbucket  | Nothing in v1                   | Link to the file in Scarn |

An embed that falls back to a link keeps its caption as the line before the link, so the comment reads the same either way:

```markdown
Recording of the failure
[View reproVideo.webm in Scarn](https://<your Scarn URL>/projects/<projectId>/artifacts/<artifactId>)
```

- **Jira Cloud** gets each embeddable file as an attachment on the issue, shown inline in the comment. If Jira doesn't return the attachment's media ID, the comment links to the attachment instead. Any other extension is linked to Scarn, whatever the field's `accept` allows.
- **GitHub** comments are posted with the GitHub App's installation token (or your token), and GitHub doesn't let those tokens upload files, so every file is linked. This is the same with the App and with a token.
- **Bitbucket** links every file in v1.

Links go to the file's page in Scarn, `/projects/<projectId>/artifacts/<artifactId>`, which shows a preview and a download button. Readers need to sign in to Scarn as a project member to open it, so people on the issue who aren't project members can't see linked files. After 30 days the page says the file has expired. A link to a shared bundle is the exception: it goes to the share link, which anyone can open.

## Versioning

The server numbers step versions. Each push that changes a step's content stores a new version; pushing the same content again stores nothing. Old executions keep the version they started with; new executions pick up the latest.

The `version` option of `defineStep`, `defineCodeStep` and MCP tool steps is deprecated and ignored. Push warns about each step that still sets it; remove it from your definitions.

## Code steps

`defineCodeStep()` defines a step whose implementation is a plain function instead of an LLM prompt. A pipeline uses it exactly like `defineStep()`'s output — use it for deterministic work (aggregation, formatting, calling an internal API) that doesn't need an agent.

```typescript
import { defineCodeStep } from "@scarn/sdk/steps";
import { z } from "zod";

export const sumScores = defineCodeStep({
  key: "sum-scores",
  name: "Sum Scores",
  inputSchema: z.object({ scores: z.array(z.number()) }),
  resultSchema: z.object({ total: z.number() }),
  fn: ({ scores }) => ({ total: scores.reduce((a, b) => a + b, 0) }),
  status: "active",
});
```

`fn` can be an inline function; export the step by name so `push` finds it. Scarn records only the module's `sourceFile` at push time, relative to the repo root (e.g. `.scarn/pipeline-builder/sum-scores.ts`). At run time the worker imports `sourceFile` from the checked-out repo and finds the step in it by `key`, so the file must exist and be committed on whatever branch the pipeline execution runs against. Closures and module-level helpers work because the whole module is imported.

The `key` is the step's identity. Pushing fails if two files define the same `key` with different `fn`s. If a module holds more than one distinct `fn` under one `key`, the step fails at run time.

The worker resolves the step with `@scarn/sdk/code-step-lookup` from the SDK installed in `.scarn/pipeline-builder/node_modules`, not the version used to push. If that SDK is too old to ship it, the step fails with `the installed @scarn/sdk is too old for inline code steps; upgrade it`, followed by the installed version (for example `installed version: 0.6.0`). Upgrade `@scarn/sdk` in `.scarn/pipeline-builder` (and commit the updated `package.json` and lockfile) to fix it.

During a run the worker writes a temporary `.code-step-runner-<uuid>.mjs` next to `sourceFile` and removes it afterwards.

`fn(input, { artifactsDir, fail, run })` also gets the absolute path of the step's artifacts folder. Write files there and return `Artifact.path("<relative path>")` in a `z.artifact` field to declare them (see [Returning a file from a code step](#returning-a-file-from-a-code-step)). Files in the folder are saved even when the step fails, unless the run was cancelled. `fail` fails the step with a named error (see [Failing with a named error](#failing-with-a-named-error)). `run` says which run the step is in (see [Linking back to the run](#linking-back-to-the-run)). A step that declares `connectors` also gets `connectors` (see [Calling connector tools from a code step](#calling-connector-tools-from-a-code-step)), and one with work item features on `project` gets `workItems` (see [Writing work items from a code step](#writing-work-items-from-a-code-step)). Store features add `store` (see [Keep data between runs](#keep-data-between-runs)) and files features add `files` (see [Keep files between runs](#keep-files-between-runs)).

See [`defineCodeStep(options)`](/scarn/reference/sdk/#definecodestepoptions) for the full option table, including `errors`.

`defineCodeStep()` also accepts [`features`](#features) — only each feature's result-schema extension applies (there's no prompt to append to on a code step). Of the work item features, a code step may hold only `read`, `create` and `update` on `project`; any other throws when the step is defined. See [Building notifications at runtime — `Notify`](#building-notifications-at-runtime--notify) for the `Features.notifications()` + `Notify` + code-step pairing.

`defineCodeStep()` also accepts [`environment`](#environment), with the same `vars` forms and rules as `defineStep()` and a `runtime` of `Runtime.managed.<id>()` (the default, `bun1`) or `Runtime.devcontainer()` (see [Runtime for code steps](#runtime-for-code-steps)). It takes `repo` with the same rules too (see [Repo access](#repo-access)): a code step that edits files is committed and pushed like an agent step, unless it uses `Repo.readOnly()` or `Repo.commit(sha)`. There is no typed env argument to `fn`: the function reads the resolved variables from `process.env`.

A code step never starts OpenCode. The worker launches the step's container (a managed runtime, or your devcontainer), runs the entrypoint, and reads the findings file the runner wrote, so a code step needs no AI provider credentials, and Scarn neither exports nor injects any for it. Scarn does not inject the OpenCode runtime mount, published port or host-gateway run args into its devcontainer, and writes no `.opencode/` files into the workspace. Those injections are what reject `docker-compose`-based devcontainer configs for AI steps, so a code step is not subject to that restriction, unless it declares `connectors` (see [Where the servers run](#where-the-servers-run)). If the runner finishes without writing its findings file, the step fails immediately.

### Linking back to the run

Every code step gets `context.run`, so a comment, check or message it sends can link to the run that sent it:

```typescript
import { defineCodeStep, z } from "@scarn/sdk/steps";

export const announce = defineCodeStep({
  key: "announce",
  name: "Announce",
  resultSchema: z.object({ message: z.string() }),
  fn: (_input, { run }) => ({
    message: run.taskRunUrl
      ? `Nightly sync finished: ${run.taskRunUrl}`
      : "Nightly sync finished",
  }),
});
```

| Field           | What it is                                                                                         | `null` when                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `taskId`        | The Task's id                                                                                      | Only with an older server                                                     |
| `pipelineRunId` | The pipeline run the step belongs to                                                               | The Task is standalone, not part of a pipeline run                            |
| `nodeId`        | The step's node in the pipeline                                                                    | The Task is standalone                                                        |
| `taskRunUrl`    | The full link to the run in the web app: the pipeline run focused on this step, or the Task's page | The server has no base URL configured, or the project's owner has no username |

Retries of a step keep the same `taskId` and link. All four fields are `null` when the Scarn server is too old to send them, so handle `null` before using one. `run` also needs an up-to-date worker: on an older one it can be missing altogether, so update your workers before using it.

In a unit test, pass `createFakeRun({ taskRunUrl: "https://example.com/run" })` from `@scarn/sdk/testing` as `run`. Fields you leave out are `null`.

### Calling connector tools from a code step

A code step can call a connector's tools from inside `fn`, as often as it needs, with no agent: search, then create if missing; page through results; call one tool per item in a loop. Declare them under `connectors`, the same connectors an agent step mounts, and call them through `context.connectors`:

```typescript
import { defineCodeStep, z } from "@scarn/sdk/steps";
import { notion } from "./connectors"; // defineConnector({ ..., tools: notionTools })

export const fileReport = defineCodeStep({
  key: "file-report",
  name: "File report",
  connectors: { notion },
  inputSchema: z.object({ title: z.string(), body: z.string() }),
  resultSchema: z.object({ pageId: z.string() }),
  fn: async (input, { connectors }) => {
    const found = await connectors.notion.search({ query: input.title });
    if (found.results.length > 0) return { pageId: found.results[0].id };
    const page = await connectors.notion.createPage({
      title: input.title,
      body: input.body,
    });
    return { pageId: page.id };
  },
});
```

- The `connectors` key is the server's name: `connectors.notion` calls the connector mounted as `notion`.
- `connectors.<key>.<tool>(args)` exists for each tool of the connector's `tools` catalog (see [Build a library of MCP tool steps](/scarn/guides/mcp-tool-steps/#bind-the-catalog-to-a-connector)). Arguments are typed and parsed with the tool's input schema before the call is sent. The result is the tool's `structuredContent`, parsed with its output schema, or the MCP content result `{ content, structuredContent }` when it declares none: the same result an MCP tool step has.
- `connectors.<key>.call(toolName, args)` is the untyped escape hatch, for a connector with no catalog or a tool missing from it. It returns the MCP content result. A catalog tool keyed `call` is only reachable this way.
- Each call takes an optional second argument `{ timeoutMs, signal }`. A call is bounded by the smallest of `timeoutMs`, the server's `timeout.execution` and 10 minutes. The step's own timeout still bounds the whole run.

The MCP client runs in the worker, not in the step's container. `fn`'s calls go to a per-run MCP bridge on the worker host, which calls the server with the same server resolution as an agent step: repository refs, machine keys, project connections, env vars and log masking. Server secrets (env, headers, connection credentials) never reach `fn`'s `process.env`. Each server keeps one connection for the whole run, so calls in a loop don't restart it. A connection that dies before a call is sent is reopened once; a call that reached the server is never retried.

The task log gets one line per call, as for an MCP tool step, without argument values or content:

```text
mcp: starting notion (managed)
mcp: notion.search called in 0.8s (ok)
mcp: notion.create-page called in 1.2s (ok)
```

#### Errors from MCP calls

A failed call throws one of these classes, exported from `@scarn/sdk/steps` and `@scarn/sdk/pipelines`. Catch one to handle it in `fn`. Left uncaught, it fails the step with its built-in name, the same name an [MCP tool step](/scarn/guides/mcp-tool-steps/#errors-retry-and-catch) fails with, so a pipeline can `.retry` or `.catch` both kinds the same way:

| Class                   | Error name               | `code`                     | When                                                                                                                        |
| ----------------------- | ------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `McpArgsError`          | `Scarn.ArgsError`        | `SCARN_ARGS_ERROR`         | The arguments don't match the tool's input schema, `timeoutMs` isn't a positive integer, or the bridge rejected the request |
| `McpToolError`          | `Scarn.McpToolError`     | `SCARN_MCP_TOOL_ERROR`     | The tool returned an error. `content` holds its content blocks                                                              |
| `McpUnavailableError`   | `Scarn.McpUnavailable`   | `SCARN_MCP_UNAVAILABLE`    | The server couldn't be started, reached or used, has no such tool, or returned a result over 1 MiB. See `reason` below      |
| `McpOutputInvalidError` | `Scarn.McpOutputInvalid` | `SCARN_MCP_OUTPUT_INVALID` | `structuredContent` is missing or doesn't match the tool's output schema                                                    |
| `McpTimeoutError`       | `Scarn.Timeout`          | `SCARN_MCP_TOOL_TIMEOUT`   | The call ran past its time limit                                                                                            |

`McpUnavailableError` carries `reason` and `detail`. `reason` is one of `start`, `connect`, `initialize`, `tool_not_found` and `output_too_large` from the server, or:

- `no_bridge`: the bridge env vars aren't set, so the code isn't running inside a Scarn run, such as in a unit test without fakes.
- `not_declared`: the server isn't one of the step's `connectors`.
- `bridge`: the bridge couldn't be reached, rejected the run's token, or sent a response the SDK doesn't understand.
- `no_fake`: a [fake client](#testing-with-fake-clients) has no fake for the tool.

```typescript
fn: async (input, { connectors }) => {
  try {
    return await connectors.notion.search({ query: input.title });
  } catch (error) {
    if (error instanceof McpToolError) return { results: [] };
    throw error;
  }
},
```

#### Health checks before `fn`

The [health checks](#health-checks) of every connector in `connectors` run before `fn` starts, as plain tool calls from the worker; no agent is involved. The rules are an agent step's: `required` checks run before `warn` checks, `serialGroup` is respected, a failed `required` check fails the step with `Scarn.HealthCheckFailed` without running `fn`, and a failed `warn` check is only logged. The checks open the connections `fn` then reuses. Only connector checks apply: `defineCodeStep` has no `healthChecks` option, and a code step has no MCP startup gate.

A dry run (`scarn work --dry-run`, and the post-push dry run of `scarn pipelines design`) launches a code step's runtime without OpenCode and runs the same checks the same way.

#### Where the servers run

A code step's runtime doesn't change because it declares `connectors`: it is still `Runtime.managed.bun1()` unless the step or its environment says otherwise. An `Mcp.local` (stdio) server is started inside the step's container, so its command must exist there. `bun1` has no `npx`, for example, and such a server fails at its first call or check with `Scarn.McpUnavailable` (`start`). Remote servers and servers authenticated by a project connection are called from the worker host and work in any runtime.

The container reaches the bridge at `host.docker.internal`. The worker adds the run args that resolve it on Linux to managed runtimes and to `image` or Dockerfile devcontainers. A compose-based devcontainer ignores those run args, so a code step that declares `connectors` or work-item features fails its launch there with "compose devcontainers aren't supported for code steps with `connectors` or work-item features yet". Use an `image` or Dockerfile devcontainer, or a managed runtime. Other code steps are unaffected.

The bridge URL and token reach only the runner process, in `SCARN_MCP_BRIDGE_URL` and `SCARN_MCP_BRIDGE_TOKEN`. The token is masked in logs. Anything `fn` launches can call the bridge while the run is live, but only for the step's own servers.

#### Testing with fake clients

Outside a run there is no bridge, so every `context.connectors` call throws `McpUnavailableError` (`no_bridge`). To unit test `fn`, pass `createFakeConnectorClients` from `@scarn/sdk/testing` as `connectors`. It is typed from the same catalogs, and arguments and results go through the same validation as the real client:

```typescript
import { failStep, McpToolError } from "@scarn/sdk/steps";
import { createFakeConnectorClients, createFakeRun } from "@scarn/sdk/testing";
import { notion } from "./connectors";
import { fileReportFn } from "./file-report";

const connectors = createFakeConnectorClients(
  { notion },
  {
    notion: {
      search: async () => ({ results: [] }),
      createPage: async ({ title }) => ({ id: `page-${title}` }),
    },
  },
);

const result = await fileReportFn(
  { title: "Crash", body: "…" },
  {
    artifactsDir: "/tmp/artifacts",
    fail: failStep,
    run: createFakeRun(),
    connectors,
  },
);
```

- A fake for a tool with an output schema returns that output; one for a tool without returns an MCP content result.
- The untyped `call(toolName, args)` goes to the connector's `call` fake.
- A tool with no fake throws `McpUnavailableError` (`no_fake`).
- A fake can throw any of the MCP error classes, such as `new McpToolError("not found", [])`, to test an error path.

There is no way yet to make real MCP calls outside a run.

#### Call GitHub as the App

The catalog's `githubApp` connector calls GitHub's REST API as the project's [GitHub App](/scarn/how-to/integrations/#github-in-steps-github-app-or-github-mcp), so comments, labels, reviews and check runs come from the Scarn bot. There's nothing to connect beyond installing the App. Its events start automations too, so one file can answer every new issue:

```typescript
import { defineAutomation, equal, onEvent } from "@scarn/sdk/automations";
import { defineCodeStep, z } from "@scarn/sdk/steps";
import { githubApp } from "@scarn/sdk/connectors";

export const greet = defineCodeStep({
  key: "greet",
  name: "Greet a new issue",
  inputSchema: z.object({ owner: z.string(), repo: z.string(), number: z.number() }),
  connectors: { github: githubApp },
  fn: async ({ owner, repo, number }, ctx) => {
    await ctx.connectors.github.create_issue_comment({
      owner,
      repo,
      issue_number: number,
      body: { body: "Thanks! A maintainer will look soon." },
    });
  },
});

export default defineAutomation({
  key: "welcome",
  scope: "project",
  rules: [
    onEvent({
      key: "opened",
      event: githubApp.events.issues,
      routes: [
        {
          when: (r) => equal(r.event.github.action, "opened"),
          to: (r) =>
            greet({
              owner: r.event.payload.repository.owner.login,
              repo: r.event.payload.repository.name,
              number: r.event.payload.issue.number,
            }),
        },
      ],
    }),
  ],
});
```

- Every operation takes `owner` and `repo`, and works only on a repo one of the project's App installations covers. Path parameters such as `issue_number` sit next to them; the request body goes in `body`.
- Each call gets a token for that repo and the one permission the operation needs. An uncovered repo or an unapproved permission throws `McpToolError`, whose content names the code, such as `GITHUB_APP_REPO_NOT_COVERED`. A project with no installation fails the run before it starts, with `GITHUB_APP_NOT_INSTALLED`. See the [errors](/scarn/how-to/integrations/#github-in-steps-github-app-or-github-mcp).
- The step never sees the token, and `githubApp` can't push code. The operations and the permission each needs are listed in the [connector catalog](/scarn/reference/connectors/#catalog).

### Writing work items from a code step

With `Features.workItems.read`, `create` or `update` on `project`, `fn` gets `context.workItems`, typed from those features: a method you have no grant for isn't on the type.

| Method                                        | Needs                | Does                                                                                                                                                                                                                            |
| --------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upsert(items)`                               | `create` or `update` | Writes up to 100 items in one transaction, keyed by `(platform, platformKey)`. A new key needs a `create` grant, an existing one an `update` grant. Returns the items written; an item no newer than the stored one is left out |
| `create(item)`                                | `create`             | Creates one `custom` item, or returns the item its `platformKey` already names, with `created: false`                                                                                                                           |
| `latestSourceUpdate({ platform, keyPrefix })` | `read`               | The newest `sourceUpdatedAt` among the project's items under the prefix, as an ISO string, or `null`                                                                                                                            |

```typescript
import { defineCodeStep, Features } from "@scarn/sdk/steps";

export const importOne = defineCodeStep({
  key: "import-one",
  name: "Import one ticket",
  features: [
    Features.workItems.create({
      scope: "project",
      labels: ["acme"],
      keyPrefix: "acme:",
    }),
    Features.workItems.update({ scope: "project", keyPrefix: "acme:" }),
  ],
  fn: async (_input, { workItems }) => {
    await workItems.upsert([
      {
        platform: "custom",
        platformKey: "acme:42",
        title: "Login fails on Safari",
        description: "Reported by support.",
        state: "open",
        sourceUpdatedAt: "2026-11-24T09:30:00Z",
        labels: ["acme"],
      },
    ]);
  },
});
```

An upserted item needs `platform` (`custom`, `jira` or `github`), `platformKey`, `title`, `description` and `sourceUpdatedAt`. `state`, `url`, `platformId`, `sourceCreatedAt`, `fields` and `labels` are optional; `state: "closed"` closes the stored item and `"open"` reopens it, and leaving out `labels` keeps an existing item's labels. A `platformId` left out or `null` never clears one already stored. `keyPrefix` on a grant limits it to keys starting with it; when several grants match a key, the longest prefix wins, and its `labels` must cover the item's.

Each call is checked twice: against the step's grants and against the project role of the user whose worker runs the step. A feature never lets the step do more than that user can. See [Importing work items](/scarn/guides/automations/#importing-work-items) for using these in a schedule, including the cursor and the ascending-order rule.

Calls go through the same per-run bridge as `context.connectors`, and the task log gets one line per call:

```text
work-items: upsert 37 (12 created, 20 updated, 5 unchanged) in 0.4s
```

A failed call throws one of these `StepError`s, exported from `@scarn/sdk/steps`:

| Class                       | Error name         | When                                                                                                                                                                                       |
| --------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WorkItemsRefusedError`     | `Scarn.StepFailed` | Nothing was written: an item has no matching grant (`apiCode` `WORK_ITEM_GRANT_MISSING`), or the user lacks the project permission (`PROJECT_FORBIDDEN`). One refusal fails the whole call |
| `WorkItemsInvalidError`     | `Scarn.ArgsError`  | The arguments are invalid or too large, such as more than 100 items or a key twice in one call; nothing was written                                                                        |
| `WorkItemsUnavailableError` | `Scarn.StepFailed` | The bridge couldn't serve the call. `reason` is `no_bridge` (not inside a Scarn run) or `bridge`                                                                                           |

To unit test `fn`, pass `createFakeWorkItems(features, { items? })` from `@scarn/sdk/testing` as `workItems`. It has the same methods as the step's context, follows the same grant, `keyPrefix`, label and newer-only rules, and starts with `items` already in the project. `.items()` returns what the project holds:

```typescript
import { failStep } from "@scarn/sdk/steps";
import { createFakeWorkItems, createFakeRun } from "@scarn/sdk/testing";

const workItems = createFakeWorkItems(features);
await importFn(
  {},
  {
    artifactsDir: "/tmp/artifacts",
    fail: failStep,
    run: createFakeRun(),
    workItems,
  },
);
expect(workItems.items().map((item) => item.platformKey)).toEqual(["acme:42"]);
```

### Keep data between runs

Each project has a small key–value store, grouped into namespaces. A code step uses it to remember things between runs: a "last checked" time, which items it has already handled, small settings or caches. Values are any JSON; Scarn never reads their structure, so parse what you read, for example with zod.

Declare each namespace the step uses with `Features.store.read({ namespace })` or `Features.store.write({ namespace })`. `write` implies `read`. Only code steps take store features; `defineStep` rejects them on agent steps. As with work items, every call is also checked against the project role of the user whose worker runs the step: reading needs `store:read` (the `read` role has it) and writing needs `store:write` (the `write` and `admin` roles have it).

```typescript
import { defineCodeStep, Features, z } from "@scarn/sdk/steps";
import { githubMcp, slack } from "@scarn/sdk/connectors";
import { formatDigest } from "./format-digest";

export const closedDigest = defineCodeStep({
  key: "closed-digest",
  name: "Post issues closed since the last digest",
  connectors: { github: githubMcp, slack },
  features: [Features.store.write({ namespace: "closed-digest" })],
  fn: async (_input, ctx) => {
    const entry = await ctx.store.get("last-sent");
    const since = entry
      ? z.string().datetime().parse(entry.value)
      : new Date(Date.now() - 7 * 86_400_000).toISOString();
    const now = new Date().toISOString();

    const closed = await ctx.connectors.github.search_issues({
      query: `repo:acme/app is:issue is:closed closed:>${since}`,
    });
    await ctx.connectors.slack.post_message({
      channel: "#eng",
      text: formatDigest(closed),
    });

    await ctx.store.set("last-sent", now, { ifVersion: entry?.version ?? 0 });
    return { posted: closed.items.length };
  },
});
```

`ctx.store` is typed from the step's features: a namespace with only `read` has no write methods.

| Method                                         | Needs   | Does                                                                                                                                  |
| ---------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `get(key)`                                     | `read`  | The live entry, `{ value, version, expiresAt, updatedAt }`, or `null` when the key is missing or expired                              |
| `list({ prefix?, after?, limit? })`            | `read`  | One page of entries in key order, `{ items, nextAfter }`; each item also has its `key`. Pass `nextAfter` as `after` for the next page |
| `set(key, value, { ifVersion?, ttlSeconds? })` | `write` | Writes one key and returns its entry with the new version                                                                             |
| `delete(key, { ifVersion? })`                  | `write` | Deletes one key. Deleting a missing key succeeds                                                                                      |
| `apply({ set?, delete? })`                     | `write` | Writes several keys of one namespace, all or nothing. Returns `{ written, deleted }`                                                  |
| `ns(name)`                                     | —       | The same methods for one of the step's namespaces                                                                                     |

With one namespace, its methods are on `ctx.store` itself. With several, pick one with `ns`: `ctx.store.ns("closed-digest").get("last-sent")`. `ns` only accepts namespaces the step declares.

#### Record progress last

Every write commits when the call returns. Nothing ties it to the run's outcome: a write is kept even if the step later throws or the run fails, and there is no rollback. A step's return value is its output and never writes to the store; the only writes are your `ctx.store` calls.

So order the writes yourself. The example above writes `last-sent` last, after the digest is posted. If anything before that fails, `last-sent` is unchanged and the next run covers the same window again. Writing it first would skip that window for good when the post fails.

The other way round, a step that does its work and then fails before its write repeats that work on the next run. If the work isn't safe to repeat, claim each item before doing it (`ifVersion: 0`) or record a per-item key as each one finishes.

#### Conditional writes with `ifVersion`

Every write bumps the entry's `version`. `ifVersion` makes a write conditional:

- `ifVersion: 0` writes only if the key doesn't exist. Use it to claim something: of two runs that race, one wins.
- Any other number writes only if the entry is still at that version, so you don't overwrite a write you haven't seen.

A mismatch writes nothing and throws a `StoreError` with code `STORE_VERSION_CONFLICT`. Catch it to skip or retry, or let the run fail:

```typescript
import { StoreError } from "@scarn/sdk/steps";

try {
  await ctx.store.set(`claim:${issue.id}`, { at: now }, { ifVersion: 0 });
} catch (error) {
  if (error instanceof StoreError && error.code === "STORE_VERSION_CONFLICT") {
    return { skipped: issue.id };
  }
  throw error;
}
```

#### Keys that change together: `apply`

Use `apply` when several keys must change together, such as moving an item from one state to another, or writing data and an index of it. Its writes commit in one transaction, or none do. Each write takes its own `ifVersion`, and each set its own `ttlSeconds`:

```typescript
await ctx.store.apply({
  set: {
    "done:123": { value: { finishedAt: now } },
    "last-sent": { value: now, ifVersion: entry.version },
  },
  delete: { "pending:123": { ifVersion: 4 } },
});
```

- One call writes to one namespace, and holds at most 100 writes. A key can't be in both `set` and `delete` (`STORE_DUPLICATE_KEY`).
- If any write is refused, nothing is written, and the `StoreError` lists each failing key in `err.failures`, as `{ key, code }`. `err.code` is that code when every failure shares one, and `STORE_WRITES_REFUSED` otherwise.
- `apply` covers store keys only. Pairing a store write with an MCP call or a work-item change still relies on write order.

#### Expiry

`set` and `apply` take `ttlSeconds`, from 60 seconds to 90 days. An expired entry reads as missing straight away (`get` returns `null`, `list` leaves it out, and `ifVersion: 0` treats it as missing), and a sweep deletes it later. Without `ttlSeconds` an entry is kept until something deletes it.

#### Limits

Some limits keep requests and rows a sane size. They apply everywhere, self-hosted included:

| Limit                            | Value  | Error                   |
| -------------------------------- | ------ | ----------------------- |
| Value size (its JSON, in UTF-8)  | 64 KiB | `STORE_VALUE_TOO_LARGE` |
| Writes in one `apply`            | 100    | `STORE_TOO_MANY_WRITES` |
| Store calls per Task run attempt | 1,000  | `STORE_RUN_CALL_LIMIT`  |
| Entries in one `list` page       | 100    | —                       |

Every `get`, `list`, `set`, `delete` and `apply` counts toward the per-run limit; a retry of the run starts again from zero.

Others depend on your plan:

- **Entries per project:** 10,000 on the free plan, no limit on `unlimited`. A write that would add keys past it fails with `STORE_PROJECT_FULL`.
- **Storage:** a value's bytes count toward the organization's storage, which artifacts, logs and sessions share. There is no separate store cap. A write that grows storage past the plan's limit fails with `USAGE_LIMIT_EXCEEDED_STORAGE` (HTTP 402 from the API). Deletes, smaller values and expired entries give bytes back.

These refusals set `err.current` and `err.limit` (entries, or bytes for storage), so the step can report how close it was. Store calls don't count toward the monthly read and write limits.

#### Not for secrets

The store isn't a secret store. Values are shown in the UI and CLI to anyone with `store:read`, and aren't masked in logs. Keep credentials on [connections](/scarn/connections/) or in [project secrets](/scarn/guides/secrets/).

A write is refused with `STORE_VALUE_LOOKS_LIKE_SECRET` when a string in the value starts with a well-known credential prefix, such as `ghp_`, `sk-` or `AKIA`. That only catches a few common mistakes: a credential without one of those prefixes is stored like any other string.

#### Testing with a fake store

Outside a run, every `ctx.store` call throws `StoreError` with code `STORE_UNAVAILABLE`. To unit test `fn`, pass `createFakeStore(features, { entries?, now? })` from `@scarn/sdk/testing` as `store`. It takes the step's own features, so it has the same namespaces and methods, and it follows the real store's rules: versions, `ifVersion` conflicts, all-or-nothing `apply`, TTLs, value size and the secret check. `entries` seeds what the project already holds, `now` sets its clock, and `.entries()` returns the live entries:

```typescript
import { failStep } from "@scarn/sdk/steps";
import { createFakeStore, createFakeRun } from "@scarn/sdk/testing";

const store = createFakeStore(features, {
  entries: [
    {
      namespace: "closed-digest",
      key: "last-sent",
      value: "2026-12-01T00:00:00Z",
    },
  ],
});
await digestFn(
  {},
  {
    artifactsDir: "/tmp/artifacts",
    fail: failStep,
    run: createFakeRun(),
    mcp,
    store,
  },
);
expect(store.entries().map((entry) => entry.version)).toEqual([2]);
```

#### Managing the store by hand

People can read and change the store too. **Settings → Store** on the project lists namespaces and entries, with each value's version, size, expiry and who wrote it last, and lets you edit a value's JSON or delete it. It also shows the project's entries and bytes against the plan's limits. From a terminal, use [`scarn store`](/scarn/reference/cli/#scarn-store): `list`, `get`, `set`, `rm`, `apply` and `usage`.

### Keep files between runs

The store holds small JSON values. For whole files, such as a weekly HTML report, a CSV export or a screenshot to compare against next time, a step uses the project's [Files](/scarn/guides/files/), the same folders people browse in the UI. A file written there is kept until someone deletes it, unlike run outputs under `/runs`, which expire.

#### Grants cover a folder

Declare each folder the step uses with a files feature. A grant covers the folder and everything below it: `/reports` covers `/reports/2026/weekly.html`, but not `/reports-old/a.html`. `path: "/"` covers the whole project, outside `/runs`.

| Feature                                           | Gives                                                        |
| ------------------------------------------------- | ------------------------------------------------------------ |
| `Features.files.read({ path })`                   | `list`, `stat`, `read`, `readText` and `readJson`            |
| `Features.files.write({ path })`                  | The reads, plus `write` of new files only                    |
| `Features.files.write({ path, overwrite: true })` | The reads, plus `write` that may also replace a file         |
| `Features.files.delete({ path })`                 | Everything above, with `overwrite`, plus `delete` and `move` |

An agent step takes the same features and uses the folders through Scarn tools instead of `context.files`: see [Files in agent steps](#files-in-agent-steps). Every call is also checked against the project role of the user whose worker runs the step: reading needs `files:read` and writing, moving or deleting `files:write`.

```typescript
import { defineCodeStep, Features } from "@scarn/sdk/steps";
import { githubMcp } from "@scarn/sdk/connectors";
import { renderReport } from "./render-report";

export const weeklyReport = defineCodeStep({
  key: "weekly-report",
  name: "Write the weekly report",
  connectors: { github: githubMcp },
  features: [Features.files.write({ path: "/reports/weekly" })],
  fn: async (_input, ctx) => {
    const day = new Date().toISOString().slice(0, 10);
    const closed = await ctx.connectors.github.search_issues({
      query: "repo:acme/app is:issue is:closed",
    });
    const file = await ctx.files.write(
      `/reports/weekly/${day}.html`,
      renderReport(closed),
    );
    return { path: file.path, revision: file.revision };
  },
});
```

`ctx.files` is typed from the step's features: with only `read` it has no `write`, and only `delete` adds `delete` and `move`.

| Method                                               | Needs    | Does                                                                                                                                                |
| ---------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list(folder, { after?, limit?, sort?, q?, kind? })` | `read`   | One page of a folder, subfolders first, as `{ items, nextAfter }`. Pass `nextAfter` as `after` for the next page                                    |
| `stat(path)`                                         | `read`   | The file, `{ path, revision, sizeBytes, contentType, updatedAt, … }`, or `null` when there is none                                                  |
| `read(path)`                                         | `read`   | The file's bytes, as a `Uint8Array`                                                                                                                 |
| `readText(path)`                                     | `read`   | The file decoded as UTF-8                                                                                                                           |
| `readJson(path, schema?)`                            | `read`   | The file parsed as JSON, and checked against a zod `schema` when given                                                                              |
| `write(path, data, { contentType?, ifRevision? })`   | `write`  | Writes a string (as UTF-8), `Uint8Array`, `ArrayBuffer` or `Blob`, and returns the file with its new revision. The type defaults from the extension |
| `delete(paths, { ifRevision? })`                     | `delete` | Deletes one path or a list. Paths without a file are skipped. Returns `{ deleted, bytesFreed }`                                                     |
| `move(from, to)`                                     | `delete` | Moves or renames a file, or a folder with everything in it, all or nothing. Needs `delete` on `from` and `write` on `to`                            |

#### Create-only by default

A `write` grant without `overwrite` only creates files. Writing to a path that already holds one writes nothing and throws a `FilesError` with code `FILES_ALREADY_EXISTS`. That keeps a step from silently replacing a file a person, or an earlier run, put there. `move` never replaces a file either, whatever the grants.

Add `overwrite: true` when replacing is the point, such as a `latest.html` that always shows the newest report. A `delete` grant implies it.

#### Name files by date instead of overwriting

Often you don't need `overwrite` at all. Put the date, or the run's start time, in the file name, as the example above does with `/reports/weekly/2026-12-20.html`. Every run adds a file, earlier ones stay to compare against, and `list("/reports/weekly", { sort: "modified" })` finds the newest. There are no versions: an overwritten file's old contents are gone.

If two runs could land on the same name, such as a retry on the same day, catch `FILES_ALREADY_EXISTS` and skip or pick another name.

#### Conditional writes with `ifRevision`

Every write bumps the file's `revision`. `ifRevision` makes a write conditional, as `ifVersion` does for the store:

- `ifRevision: 0` writes only if no file is there.
- Any other number writes only if the file is still at that revision, so you don't replace a change you haven't seen. This needs a grant that may overwrite.

A mismatch writes nothing and throws a `FilesError` with code `FILES_REVISION_CONFLICT`. `delete` takes `ifRevision` too, with a single path.

```typescript
import { FilesError } from "@scarn/sdk/steps";

const current = await ctx.files.stat("/reports/latest.html");
try {
  await ctx.files.write("/reports/latest.html", html, {
    ifRevision: current?.revision ?? 0,
  });
} catch (error) {
  if (error instanceof FilesError && error.code === "FILES_REVISION_CONFLICT") {
    return { skipped: "someone else changed latest.html" };
  }
  throw error;
}
```

#### Save outputs when the step succeeds

A step that already writes its results as [outputs](#returning-a-file-from-a-code-step) can keep them in Files without calling `ctx.files` at all. `Features.files.saveOutputs({ from, to })` copies the outputs matching the glob `from` into the folder `to` once the run succeeds:

```typescript
features: [
  Features.files.write({ path: "/reports/weekly", overwrite: true }),
  Features.files.saveOutputs({ from: "report/**", to: "/reports/weekly" }),
],
```

- `from` is relative to the step's outputs. `*` matches within one folder and `**` any number of folders. Bundle files count as outputs too.
- Each output keeps its path below the part of `from` before the first wildcard: with `report/**`, `report/assets/app.css` is saved as `/reports/weekly/assets/app.css`. A `from` with no wildcard, such as `out/summary.md`, saves that one file into `to`.
- The step needs a `Features.files.write` (or `delete`) grant covering `to`; without one, defining the step throws. Existing files are replaced only when that grant has `overwrite: true`.
- It works on code and agent steps, and only for a run that succeeds. No matching output saves nothing.
- The save is all or nothing. If it fails, for example because a file exists and the grant can't overwrite it, or the project is out of storage, nothing is saved and the run fails with `Scarn.FilesSaveFailed`. The underlying code, such as `FILES_ALREADY_EXISTS`, is in the error's cause. `retry` and `catch` can name it like any other [built-in error](/scarn/guides/pipelines/#errors-retries-and-timeouts).

#### Writes are kept

As with the store, every write, move and delete commits when the call returns, and is kept even if the step later throws or the run fails. Write the files a later step depends on last, or name them so a retry can find and skip them.

#### Limits and errors

| Limit                            | Value                                           | Error                                                |
| -------------------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| File size                        | 100 MiB                                         | `FILES_FILE_TOO_LARGE`                               |
| Files calls per Task run attempt | 2,000                                           | `FILES_RUN_CALL_LIMIT`                               |
| Files in one `move`              | 10,000                                          | `FILES_MOVE_TOO_LARGE`                               |
| Files per project, storage       | See [Files limits](/scarn/guides/files/#limits) | `FILES_PROJECT_FULL`, `USAGE_LIMIT_EXCEEDED_STORAGE` |

Every refusal throws `FilesError`, a [`StepError`](#failing-with-a-named-error) named `Scarn.StepFailed`, and changes nothing. `err.code` tells refusals apart: besides the codes above, `FILES_ALREADY_EXISTS`, `FILES_REVISION_CONFLICT`, `FILES_NOT_FOUND` (from `read`), `FILES_GRANT_MISSING` (no grant covers the path), `FILES_INVALID_PATH` and `FILES_RESERVED_PATH` (anything under `/runs`). Usage refusals also set `err.current` and `err.limit`.

#### Files in agent steps

An agent step with files features gets Scarn tools for the folders they name, and its prompt lists the folders and the tools:

| Tool                   | Registered with     | Does                                                                                                                                           |
| ---------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `scarn-files-list`     | Any files feature   | Lists a folder, up to 5 levels deep, with sizes, revisions and last modified                                                                   |
| `scarn-files-read`     | Any files feature   | Returns a text file's lines (capped at 50,000 characters) and its revision; a binary file returns only its details                             |
| `scarn-files-download` | Any files feature   | Copies a file into the agent's worktree, by default to `.scarn/files/<path>`; never outside the worktree, never over a local file unless asked |
| `scarn-files-write`    | `write` or `delete` | Writes text, or a file from the worktree; creates only, unless it passes the `ifRevision` it read and a grant allows replacing                 |
| `scarn-files-move`     | `delete`            | Moves a file or folder                                                                                                                         |
| `scarn-files-delete`   | `delete`            | Deletes files, optionally only at an `ifRevision`                                                                                              |

The API checks every call against the step's grants, as for a code step, and an agent's writes are kept at once too.

#### Testing with fake files

Outside a run, every `ctx.files` call throws `FilesError` with code `FILES_UNAVAILABLE`. To unit test `fn`, pass `createFakeFiles(features, { files?, now? })` from `@scarn/sdk/testing` as `files`. It takes the step's own features, so it has the same methods, and it checks the same grants, create-only writes, revisions, paths and size limit as the real Files. `files` seeds what the project already holds, `.files()` returns every stored file and `.text(path)` one file's text:

```typescript
import { failStep } from "@scarn/sdk/steps";
import { createFakeFiles, createFakeRun } from "@scarn/sdk/testing";

const files = createFakeFiles(features, {
  files: [
    { path: "/reports/weekly/2026-12-13.html", data: "<h1>Last week</h1>" },
  ],
});
await weeklyFn(
  {},
  {
    artifactsDir: "/tmp/artifacts",
    fail: failStep,
    run: createFakeRun(),
    mcp,
    files,
  },
);
expect(files.files().map((file) => file.path)).toContain(
  "/reports/weekly/2026-12-20.html",
);
```

### Failing with a named error

A code step fails with `Scarn.StepFailed` when `fn` throws. To fail with a name a pipeline can [`retry` or `catch`](/scarn/guides/pipelines/#errors-retries-and-timeouts), declare it in `errors` and throw a `StepError`, or call `context.fail`:

```typescript
import { defineCodeStep, StepError, z } from "@scarn/sdk/steps";

export const rejectReport = defineCodeStep({
  key: "reject-report",
  name: "Reject report",
  errors: ["Report.Rejected"],
  inputSchema: z.object({ filed: z.string() }),
  fn: ({ filed }, { fail }) => {
    if (filed === "") fail("Report.Rejected", "nothing was filed");
    throw new StepError("Report.Rejected", `rejected ${filed}`, {
      code: "REPORT_REJECTED",
    });
  },
});
```

- `new StepError(name, message, { code?, cause? })` and `fail(name, message, { code?, cause? })` do the same thing. `fail` is typed to accept only the built-in names and the step's `errors`; a `throw` can't be type-checked.
- The worker checks the name again. A name that is neither a built-in error nor in the step's `errors` is reported as `Scarn.StepFailed`, and the task log says why. `Scarn.All` only matches errors in `retry` and `catch`, so it is never accepted as a thrown name.
- The Task's error carries the name, the message and `code`, which defaults to `SCARN_STEP_ERROR`.
- A `StepError` is recognised by a brand, not `instanceof`, so one from another copy of the SDK still counts. `isStepError(value)` checks for it.
- The MCP error classes above are `StepError`s with built-in names, which is why an uncaught one keeps its name.
- When calling `fn` from a unit test, pass `failStep` as `fail` and `createFakeRun()` from `@scarn/sdk/testing` as `run`.

## Pushing steps

Push steps from the repository root:

```bash
scarn pipelines push
```

This pushes every step exported from the `.ts` files in `.scarn/pipeline-builder/`, then publishes every built `<key>.json` pipeline and automation (see [Writing and publishing](/scarn/guides/pipelines/#writing-and-publishing)). The `key` identifies each step on the server, which numbers its versions.
