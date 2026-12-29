
# Scarn pipeline authoring reference

## 0. The directory

You are working inside `.scarn/pipeline-builder/`. `scarn pipelines push`
scans **this directory only** — not subdirectories.

| File                             | Role                                                                 |
| --------------------------------- | --------------------------------------------------------------------- |
| `<pipeline-key>.ts`              | One pipeline. Must `export default definePipeline({ ... })`.          |
| `<pipeline-key>.json`            | Written by `scarn pipelines build` from the `.ts`. Never edit by hand; rebuild it. |
| `steps.ts`                       | Shared steps as **named** exports. Optional; steps may live inline.   |
| `environments.ts`                | Named environments (`defineEnvironment`) as **named** exports. Optional. |
| `default.ts`                     | The project automation (`key: "default"`). Starts a pipeline when a work item is ready (§5). |
| `push.ts`                        | Generated on every push. Never edit. Skipped by the scanner and by the typecheck. |
| `mcp/<server>.lock.json`, `mcp/<server>.tools.ts` | Written by `scarn mcp pull` (§1, "MCP tool steps"). Never edit; pull again. Not scanned by push. |
| `package.json`, `tsconfig.json`  | Scaffolded. `@scarn/sdk` + `zod` are the only deps; import `z` from the SDK, not from `zod`. |

A pipeline has two halves. Its **steps** (`defineStep`, `defineCodeStep`) are
pushed to the server with `scarn pipelines push`. Its **flow** (which step
runs after which, and with what) is compiled by `scarn pipelines build` into
`<key>.json`, a pipeline document that `push` also publishes.

{{pipeline-authoring:reference/sdk.md}}

## 7. The default pipeline

Every new pipeline starts from one compile-verified file, `bug-pipeline.ts`.
The scaffold has already written it into this directory, with its built
`bug-pipeline.json` next to it, and it is reproduced in *The default pipeline
file* at the end of this section. Do not author the steps or the `flow` from
scratch and do not pick a different shape: edit that file in place and adapt
it to this repository, then rebuild the JSON. It is an opinionated starting
point, not a fixed one: when the user asks to change the shape, change it.
What the agent can reach changes how `investigateAndReproduce` is configured,
not which pipeline you build.

| Node | Kind | What it produces |
| --- | --- | --- |
| `evaluate` | step, `Runtime.host()`, `Repo.readOnly()`, given the report's title and description | `quality` (0–1), `missingDetails[]`, a restated summary |
| `request-details` | `defineCodeStep`, `Repo.readOnly()`, then `insufficient-detail` (`fail`) | a comment draft asking for the missing details |
| `investigate-and-reproduce` | step, devcontainer, `Repo.readOnly()`, given the report's title and description | report, `reproduced`, `reproductionConfidence` (0–1), a `reproVideo` recording (or null), suspected root cause, evidence |
| `report-reproduction` | `defineCodeStep`, `Repo.readOnly()` | a comment draft embedding the recording |
| `failing-test` | step, devcontainer, `Repo.readOnly()` | a failing test (its files' paths and content), or `testWritten: false` with a reason |
| `propose-fix` | step, devcontainer, `Repo.readOnly()` | a fix proposal for a human to review |
| `approve-fix` | `decision` (approve / reject) | the reviewer's `action`; `reject` ends at `fix-rejected` (`fail`) |
| `fix` | step, devcontainer, `readWrite` (the default) | the failing test and the approved fix, committed, with a stated confidence |

How it is wired, and why:

- **The report goes in explicitly.** `start` binds a title and description
  into `evaluate`, and `evaluate`'s chain passes them on
  (`r.input.title`, `r.input.description`) to `investigateAndReproduce`, which
  trusts the original report over `evaluate.summary` when they differ. Later
  steps work from the earlier results; reach the report with
  `r.node(investigateAndReproduce).input` if one needs it.

- **A low bar to start.** `evaluate`'s chain only stops reports with nothing
  to start from (`quality` below `0.1`), so a user's first run almost always
  reaches the investigation. `requestDetails` is code, not an agent: it turns
  `missingDetails` into a `feedback_request` notification suggesting
  `work_item_platform_comment`, which becomes a draft a human approves before
  it is posted on the work item. The run then ends at `insufficientDetail`.
  Leave the `0.1` threshold alone.
- **Investigation is the step that matters.** Everything after it works from
  its evidence. Give it every tool the user picked in phase 3 — the browser,
  logs, a read-only database, error tracking, internal APIs — and name in its
  prompt what each one is for.
- **A high bar to write a test.** `reproductionConfidence` is the step's own
  judgement of whether it reproduced the bug and understands its cause. Only
  a confident reproduction (at least `0.8`) goes on towards `failingTest`;
  anything less ends the run at `notReproduced`, with the investigation report
  as its result.
- **The recording is an optional artifact.** `reproVideo` is a nullable
  `z.artifact` field the agent fills with `scarn-submit-artifact`. The first
  route of `investigateAndReproduce`'s chain needs both the confidence and
  `exists` on `reproVideo`: only a run that recorded the failure goes through
  `reportReproduction`, a code step whose comment draft embeds the recording
  with `Artifact.embed({ step: investigateAndReproduce, path: "reproVideo" }, ...)`,
  and then on to `failingTest`. A confident run without a recording goes
  straight to `failingTest`.
- **A human approves the fix.** `proposeFix` reads the code but changes
  nothing, and always goes to `approveFix`, a `decision` node with `approve`
  and `reject` actions. Approving it in the dashboard lets `fix` apply the
  proposal; rejecting it ends the run at `fixRejected`. Keep it unless the
  user asks to remove it; add a `revise` action that loops back to
  `proposeFix` only if they ask for one.
- **Judgement calls can be overruled; policy can't.** Every route is
  labelled. `evaluate`'s quality check and `investigateAndReproduce`'s
  confidence routes (with their `otherwise`) are `overridable: true` on the
  whole `next`: a person who reads the trace can send a 0.78 run on to
  `failingTest`, or stop a confident one. `approveFix` is a decision and is
  never marked. Keep the marks when you adapt the file, and mark any new
  threshold over an agent's score the same way.
- **Whole results, passed forward.** Each step gets every earlier result it
  can use as an arg named after the step that produced it, and declares those
  fields in its `input` schema with the producer's schema. Each chain reads
  them from `r.result`, `r.input` or `r.node(...)`.
- **Nothing changes before a person decides.** Every step before
  `approveFix` is `Repo.readOnly()`, so it pushes nothing, and the two code
  steps only draft notifications a person approves. `failingTest` reports its
  test files in `tests`; `fix`, the only `readWrite` step, writes them and
  then the fix, on one work branch. The build has no
  `PIPELINE_UNGATED_SIDE_EFFECT` warning; keep it that way when you adapt it
  (§4, "A decision before every side effect").

Adapting `investigateAndReproduce` to what the agent can reach:

- **A running app it can sign in to.** Keep the Playwright server and the trace
  choreography in its prompt: set the viewport before starting the trace,
  wait after the final triggering action, stop the trace last. **Keep that
  ordering.** Stopping the trace immediately after the triggering action is
  the single most common way to lose the evidence, because delayed redirects,
  toasts, validation errors and forced logouts are the actual bug more often
  than not. Replace `APP_URL` and the sign-in instructions: tell the agent
  exactly how to obtain credentials (a named tool, named env vars, or a
  documented test account), and if it cannot, it must report auth as blocked
  rather than guess.
- **No reachable app.** There is no trace. Remove the Playwright connector
  and its `connectors` entry, `APP_URL`, the `appUrl` arg and the browser procedure;
  have it reproduce from the code, the tests and the other tools, and remove
  `reproVideo`, `reportReproduction` and its chain, and the first route of
  `investigateAndReproduce`'s chain, leaving the confidence check that goes
  straight to `failingTest`. Rewrite what earns a `reproductionConfidence`
  above 0.8 for this case (a code path the evidence pins down, a test it could
  run), or nothing will ever reach `failingTest`.
- **Other tools the user picked** (a read-only database, logs, an internal
  API). Define each once with `defineConnector` in `connectors.ts`, mount it
  in the `connectors` of every step that uses it, and name in the prompt what
  it is for and when to use it. Write its credentials inline as
  `Env.secret("NAME")` unless the user says they're machine-only.
- **Off-limits systems.** Write what must never be touched into every step's
  prompt, not just this one.

Health checks, per §10's rules: every connector gets a `tool` check calling
the tool the user chose. Keep a server's checks `required` when the step
cannot work without it, and set its checks to `warn` when it only helps;
change a check for one step with the builder, never by copying the server.
`investigateAndReproduce` also checks the Playwright CLI (`warn`), and
`failingTest` and `fix` each check the test runner (`required`), in their own
`healthChecks`. Replace the template's `vitest` with this repository's runner,
keeping `npx --no-install` and a flag that does no work. Drop the Playwright
CLI check along with the server when there is no reachable app.

Rename keys only if the user asks; a step's `key` is its node id, so renaming
one renames the node in `bug-pipeline.json` too. Rewrite every prompt for this
repository's test framework, vocabulary and conventions — never for the seeded
work item's feature, symptom or data. The pipeline runs on every item of its
kind.

## 8. Writing a good `agentPrompt`

{{pipeline-authoring:reference/agent-prompts.md}}

## 9. Validate, then push

### Typecheck

The scaffolded `package.json` has a `typecheck` script and the scaffolded
`tsconfig.json` is already configured for it. Run one of these from
`.scarn/pipeline-builder/` — whichever matches the lockfile in that directory:

```sh
# bun
bun run typecheck

# npm / pnpm / yarn
npm run typecheck
pnpm run typecheck
yarn run typecheck

# deno
deno check *.ts
```

A clean directory typechecks with zero output, so **every error you see is
yours**. `push.ts` is generated and is excluded from the typecheck.

### Push

The CLI resolves `.scarn/pipeline-builder` relative to the **current working
directory**, so every command below runs from the repository root. Run them in
this order:

```sh
# 1. Send the steps to the server.
cd ../.. && "$SCARN_CLI" pipelines push

# 2. Compile every pipeline file into <key>.json, and check it against the steps.
cd ../.. && "$SCARN_CLI" pipelines build

# 3. Upload a built pipeline. Repeat for each pipeline you changed.
cd ../.. && "$SCARN_CLI" pipelines publish .scarn/pipeline-builder/bug-pipeline.json
```

`$SCARN_CLI` is the absolute path to the running CLI. If it is unset, fall
back to plain `scarn pipelines ...`.

- `push` uploads named environments, sends steps, then publishes every built `<key>.json`: pipelines,
  then automations such as `default.json`.
- `build` writes `<key>.json` next to each pipeline file and validates it. A
  build error names the `.ts` line and the JSON path; fix the `.ts` and build
  again. `build bug-pipeline.ts` builds one file.
- `publish` uploads one document as that pipeline's new active version.

A successful publish is the finish line: the pipeline is live.
