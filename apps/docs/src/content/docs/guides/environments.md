---
title: Environments
description: Share runtime and variable configuration across steps
---

An environment selects a runtime and environment variables. It has no
connectors: a step mounts those in its `mcps` (see
[Connectors](#connectors)). It has no branch: see [Branches](#branches). Use a **named environment** for configuration shared across steps, or
an **inline environment** for step-specific settings and input-dependent values.
Repository write policy is separate: set `repo` on the step, not inside
`environment`. Every runtime, including host, gets a repository checkout.

## Use a named environment

Define it with `defineEnvironment` in any `.ts` file in
`.scarn/pipeline-builder/`, next to your steps:

```typescript
// .scarn/pipeline-builder/environments.ts
import {
  defineEnvironment,
  Env,
  Runtime,
} from "@scarn/sdk/definitions/environments";

export const review = defineEnvironment({
  name: "review",
  description: "Shared review tools",
  runtime: Runtime.managed.bun1(),
  vars: {
    BASE_URL: "https://staging.example.com",
    SERVICE_TOKEN: Env.inherit({ secret: true }),
  },
});
```

`Env.inherit({ secret: true })` reads `SERVICE_TOKEN` from the worker machine
(`.scarn/.env`, then its environment) and masks it in logs. Scarn stores only
the name.

`defineEnvironment` takes `name`, and optionally `description`, `runtime` and
`vars`. It returns an **environment handle**. Pass
the handle to a step, or name the environment as a string:

```typescript
import { defineStep, Repo } from "@scarn/sdk";
import { review } from "./environments";

export const reviewStep = defineStep({
  key: "review",
  name: "Review",
  environment: review, // or "review"
  repo: Repo.readOnly(),
  agentPrompt: ({ env }) => `Review the app at ${env.BASE_URL}.`,
});
```

Both forms store the same step. The handle adds two things:

- The prompt's `env` is typed from the environment's declared, non-secret
  `vars`. With a name, `env` is `Record<string, string>`.
- Some mistakes fail as soon as the step is defined, such as a code step
  given a host environment. With a name, these are caught when you push or
  when the run starts.

Names use lowercase letters, digits, and hyphens, starting with a letter or
digit. `vars` is a record only: an environment is shared by steps with
different inputs, so it has no function form and no `{{input.…}}` templates.
`defineEnvironment` runs the same checks as inline settings (no static
secrets, no `setup` vars on host).

### Push and versions

[`scarn pipelines push`](/scarn/reference/cli/#scarn-pipelines-push-project)
uploads every environment it finds before it uploads steps. Scarn stores each
environment per project, with numbered versions. Content identical to the
latest version publishes nothing:

```text
✓ environment review v3 → published (environments.ts)
```

A run uses the latest version of its environment when a worker claims it. To
change the shared configuration, edit the definition and push again; the next
new Task uses it. **You do not need to re-publish the pipeline.** A
continuation, reply or retry of an existing Task keeps the version its first
run used.

Names are checked when you publish. Pushing a step that names an environment
the project doesn't have fails. The run checks again when it starts, because
the environment can change after the step is published.

Removing a definition from your files doesn't delete the environment from
Scarn. Deleting is an API call, `DELETE /projects/:projectId/environments/:name`.
It is refused while an active step names the environment. A deleted name can be
used again, and its version numbers carry on. A run that names a deleted
environment fails with `SCARN_ENVIRONMENT_NOT_FOUND`; it never silently selects
another environment.

## Use inline settings

Inline configuration is published with the step. It accepts `runtime` and
`vars`; `vars` can be a record or a function of the typed input:

```typescript
import { defineStep, Runtime } from "@scarn/sdk";
import { z } from "zod";

export const inspect = defineStep({
  key: "inspect",
  name: "Inspect",
  input: z.object({ targetUrl: z.string() }),
  environment: {
    runtime: Runtime.managed.bun1(),
    vars: ({ input }) => ({ TARGET_URL: input.targetUrl }),
  },
  agentPrompt: ({ env }) => `Inspect ${env.TARGET_URL}.`,
});
```

Unlike named environments, inline variable functions retain input templates.
Change inline settings by pushing the step definition again. See
[`Env`](/scarn/reference/sdk/#env) for variable helpers,
[Project secrets](/scarn/guides/secrets/) for credentials saved in Scarn, and
[Secrets](/scarn/guides/steps/#secrets) for worker credentials.

## Use any image

`Runtime.image(ref)` runs the step in a container started from an image you
name, such as a public toolchain image or one your team builds:

```typescript
export const webAppBrowser = defineEnvironment({
  name: "web-app-browser",
  description: "Playwright's image, for reproducing bugs in a browser.",
  runtime: Runtime.image("mcr.microsoft.com/playwright:v1.57.0-noble"),
  vars: {
    PLAYWRIGHT_HEADLESS: "1",
    LOCAL_DEV_API_KEY: Env.inherit({ secret: true }),
  },
});
```

The worker clones your repository into the container and runs the agent there,
as with a [managed runtime](/scarn/guides/steps/#managed-runtimes-for-agent-steps).

- **The reference.** `ref` must be an OCI image reference,
  `[registry/]name[:tag][@digest]`. An invalid one throws when you define the
  environment or step, and the server rejects it. A digest
  (`…@sha256:…`) is optional, and recommended when you want the same image on
  every run.
- **Used as built.** Scarn runs no setup commands and uses the image's default
  user. If you need setup commands, a different user or your project's
  toolchain, use [`Runtime.devcontainer()`](/scarn/how-to/devcontainer/).
- **It needs `sh`.** The image must have a POSIX shell at `/bin/sh`.
  Distroless images fail at start with an error naming the image.
- **Private registries.** The worker pulls with its own Docker credentials:
  run `docker login <host>` on each worker machine. Scarn never stores
  registry credentials. A pull that fails (image not found, access denied,
  platform mismatch) fails the run with an error naming the image and the fix.
- **First run pulls.** The first run on each worker machine pulls the image,
  and the pull counts toward start time. Prefer small images, or pull them on
  the worker ahead of time.
- **Agent and MCP tool steps only.** A code step can't use an image: the
  worker installs its dependencies with a known JavaScript runtime. Inline,
  `Runtime.image()` is a type error on a code step; a handle throws when the
  step is defined; a name is rejected when you publish and when the run
  starts. Use `Runtime.managed.bun1()` or `Runtime.devcontainer()` there.
- **Worker version.** Workers need Scarn CLI 0.8.37 or later. An older worker
  that claims an image run is told to upgrade the Scarn CLI.

Pass secrets with `Env.inherit({ secret: true })`: each worker machine supplies
the value from `.scarn/.env` or its environment.

## Connectors

Environments no longer take `connectors`. To give a step a service from the
[connector catalog](/scarn/reference/connectors/), import its handle and mount
it in the step's `mcps` (`import { datadog } from "@scarn/sdk/connectors"`,
then `mcps: { datadog }`), and connect the service to the project. Pushing an
environment with `connectors` is rejected with a `422`; one stored with
`connectors` still loads, without them, and Scarn logs a warning naming the
import to use. See
[Environments no longer take connectors](/scarn/reference/connectors/#environments-no-longer-take-connectors).

## Startup gate

Before the first prompt, the worker waits up to 60 seconds for every server in
the step's `mcps`, connectors included, to report `connected`. A server that
reports `failed`, `needs_auth` or `disabled`, is still `pending`, or never
registers with OpenCode fails the run with `SCARN_CONNECTOR_UNAVAILABLE`. The
failure lists each server, its status and OpenCode's error. This runs whether
or not the step declares health checks; declared checks run after it. Servers
that only appear in the repository's own OpenCode config are not checked.

## Choose an environment when a Task starts

A standalone Task can run in a different named environment without changing
the step. Pick it in the dashboard's start dialog (see [Start one Task](/scarn/how-to/run-on-a-work-item/#start-one-task))
or send `environment` to `POST /api/tasks`:

```jsonc
{
  "projectId": "…",
  "workItemId": "…",
  "stepDefinitionId": "…",
  "stepDefinitionVersion": 3,
  "environment": { "name": "staging" },
}
```

`environment` is optional. Leave it out and the Task runs as the step defines
it. Retries and replies keep the Task's environment.

:::note
Tasks used to accept `environment.extraConnectors` to add connectors for one
Task. That was removed, and sending it is a `422`. To give a step a connector,
mount its handle in the step's `mcps`
(`import { datadog } from "@scarn/sdk/connectors"`), or
[connect the service to the project](/scarn/how-to/connect-a-tool-to-a-step/#use-a-project-connection).
A Task saved with extra connectors still runs, without them, and its run logs
a warning naming the handles to use.
:::

### Run in another named environment

`environment.name` replaces the step's own environment, named or inline, or the
repo default for a prompt Task. Replacing an inline environment drops its
variables, so the named one must provide any the step's prompt reads. The
step's own `mcps`, `healthChecks` and `repo` always apply.

The environment must fit the step:

- it exists and isn't deleted
- a code step can't get a host or image runtime
- every `{{env.X}}` in the step's `repo.baseBranch` is a non-secret variable
  it declares

Scarn checks this when the Task is created, and again against the version the
run uses when the run starts, because the environment can change in between.
At start, a misfit fails the run with
`Environment "staging" doesn't fit this step: …`.

The worker also checks the step's prompt, or an MCP tool step's args, before
the step starts: every `{{env.X}}` they read must be a non-secret variable of
the environment the run uses. Otherwise the run fails with
`SCARN_ENVIRONMENT_UNRESOLVED`, naming the tokens, instead of rendering them
empty. A step without declared variables reads the worker's environment, so
its prompt isn't checked.

### Per-run and per-target values

You can't pass values into an environment when work starts. Put values that
change on every run in the step's input, and read them from an inline
environment or the prompt. Values that differ by target, such as staging and
production, belong in separate named environments; pick one at start. They
can share a base object in TypeScript:

```typescript
const base = { runtime: Runtime.managed.bun1() };

export const staging = defineEnvironment({
  ...base,
  name: "staging",
  vars: { BASE_URL: "https://staging.example.com" },
});
export const production = defineEnvironment({
  ...base,
  name: "production",
  vars: { BASE_URL: "https://example.com" },
});
```

### Errors when starting a Task

`POST /api/tasks` refuses a selection with a `422`. No Task is created.

| Code                                | When                                                                                                                       | `meta`           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `ENVIRONMENT_NOT_FOUND`             | The named environment doesn't exist                                                                                        | `name`           |
| `ENVIRONMENT_OVERRIDE_INCOMPATIBLE` | The environment doesn't fit the step. `reason` is `code_step_host_runtime`, `code_step_image_runtime` or `base_branch_env` | `name`, `reason` |

## Defaults

| Step configuration                                                    | Runtime selection    |
| --------------------------------------------------------------------- | -------------------- |
| Agent step, `environment` omitted                                     | Repository discovery |
| Agent step, inline environment without `runtime`                      | Repository discovery |
| Code step, `environment` omitted                                      | Managed `bun1`       |
| Code step, inline environment without `runtime` (including vars-only) | Managed `bun1`       |
| Either step, named environment without `runtime`                      | Repository discovery |

**Repository discovery** checks `.devcontainer/devcontainer.json`, then root
`devcontainer.json`, in the selected code checkout. If neither exists, it uses
managed `bun1`. A discovered but malformed config or a failed container build
fails the run, rather than falling back.

An explicit `Runtime.devcontainer()` requires one of those canonical configs.
An explicit config path must exist and be valid; missing, malformed, or failing
explicit configs never fall back. `Runtime.image(ref)` never falls back
either. Code steps cannot resolve to host or an image, including through a
named environment. `repo` defaults to `Repo.readWrite()` for every
runtime; use `Repo.readOnly()` when the worker should not commit or push.

## Branches

Environments have no branch. A step's repo settings pick the branch it starts
from and the branch it commits to; see [Branches](/scarn/guides/steps/#branches)
and the order in [Base branch](/scarn/guides/workers/#base-branch). A
`baseBranch` can read a variable declared here with `{{env.X}}`.

A named environment is read from Scarn, never from Git. Its devcontainer stays
in your repository: `runtime`'s devcontainer path is resolved in the selected
code checkout when the run starts, so the config must exist on that branch.

## Validation and diagnostics

`scarn pipelines push` checks environments offline before any upload. A step
that names an environment by string must name one defined in the builder
directory or already in Scarn; otherwise the push fails before uploading
anything. The worker validates the environment again when preparing execution.

Runtime diagnostics identify the environment source, its version, the
resolved runtime, checkout branch, variable names and sources (`value`,
`worker`, `secret:worker` or `secret:scarn`)—not values.
Use [`scarn work --dry-run`](/scarn/reference/cli/#what-a-dry-run-tests) to inspect
the resolved runtime before executing a prompt. The dry run also prints where each `secret` variable would come from and each
gated MCP server's status. It never fetches secret values.

## Failure codes

These codes stop a run before the agent gets its prompt. The run's failure
message names the variables or servers involved, never values.

| Code                           | What happened                                                                                                                                                                                                                                                                   | How to fix it                                                                                                                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SCARN_ENVIRONMENT_NOT_FOUND`  | The step names an environment that isn't in Scarn, for example because it was deleted after the step was published                                                                                                                                                              | Define the environment with `defineEnvironment` and run `scarn pipelines push`, or point the step at another environment and push again                                                                                                                                                  |
| `SCARN_ENVIRONMENT_UNRESOLVED` | A required `worker` variable is not set on the worker, or a `secret` variable's name is in neither `.scarn/.env` nor the project's secrets, or the request to Scarn for secrets failed, or a `{{env.X}}` in the step's `baseBranch` names a variable that isn't declared or set | Set the `worker` variable in `.scarn/.env` or the worker's environment, or mark it `optional`. Save the secret in [project settings](/scarn/guides/secrets/#save-a-secret) or set it in `.scarn/.env`. If Scarn was unreachable, retry the run                                           |
| `SCARN_SECRET_WITHHELD`        | The project has a `secret` variable's secret, but Scarn held it back: it isn't marked "Can be sent to workers", or the user who claimed the run lacks `secret-values:read`. The message names each secret and its fix, plus any other missing variables                         | Set the name in the worker's `.scarn/.env`, or turn on "Can be sent to workers" for the secret in Settings → Secrets, or ask an admin for a role that can receive values. See [Sending values to workers](/scarn/guides/secrets/#sending-values-to-workers)                              |
| `SCARN_REPO_BRANCH_INVALID`    | The step's `baseBranch` rendered empty or to an invalid branch name, or names a secret variable, or `WorkBranch.base()` would commit onto a base the step didn't name                                                                                                           | Fix the template or the variable it reads. For `WorkBranch.base()`, set an explicit `baseBranch` such as `"main"`. See [Base branch](/scarn/guides/workers/#base-branch)                                                                                                                 |
| `SCARN_ENVIRONMENT_INVALID`    | The environment has an invalid field, such as `connectors`, which environments no longer take                                                                                                                                                                                   | Fix the field the message names. To replace `connectors`, mount each connector's handle in the step's `mcps`; see [Connectors](#connectors). Inline environments and environment handles report this when you define or publish the step; names when you publish and when the run starts |
| `SCARN_CONNECTOR_UNAVAILABLE`  | A step `mcps` server, connector or not, didn't report `connected` within 60 seconds of startup                                                                                                                                                                                  | Read each server's status and error in the message. Check its variables hold valid credentials, that its command or URL works from the runtime, and that it doesn't need interactive auth. Run `scarn work --dry-run` to see the status                                                  |
