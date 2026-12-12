# Pipeline designer eval

Checks what the designer drafts from a description ("New with AI" in the
builder) against 13 cases: the prototype's three example prompts and ten
more covering schedules, issue events, Slack mentions, pipelines you start
by hand, side effects that need a decision gate, and three cases where a
pipeline the project already has should be reused.

| File                 | What it holds                                                                         |
| -------------------- | ------------------------------------------------------------------------------------- |
| `cases.ts`           | The cases: prompt, fixture catalog, expectations                                      |
| `fixture-catalog.ts` | What the project holds before the designer starts (the three starters, active)        |
| `grade.ts`           | The deterministic grader                                                              |
| `drive-designer.ts`  | Drives one case through the API: seed, open a designer chat, wait for the turn, grade |
| `run.ts`             | The runner, `bun run eval:designer`                                                   |

## What a draft must do

`gradeDraft(case, bundle)` takes the bundle as `GET …/drafts/latest`
returns it (`draft.bundle`) and checks, with the validators saving a draft
runs (fed from the fixture catalog, no database):

- **bundle shape**: it is a builder bundle (`saveBuilderDraftsBodySchema`).
- **steps validate**: each step is a valid step definition, and its `base`
  fits the catalog (no creating a key the project has with other content).
- **pipeline validates**: `validatePipeline` with no errors.
- **no `PIPELINE_UNGATED_SIDE_EFFECT`**: every side effect is behind a
  decision.
- **automation validates**: `validateAutomation`, project scope, no
  scheduled step with work item grants.
- **reuses `<key>`** (reuse cases): the automation starts the existing
  pipeline, and the draft doesn't change it. Other cases must draft a
  pipeline.
- **starts on `<event>`** / **started by hand**, and **does the side
  effect**, when the case expects them.

The grader, the cases and the driver are unit-tested in CI
(`packages/core/tests/evals/pipeline-designer/unit/`), including every
starter's bundle as a passing draft. The runner itself is not part of
`bun run validate`: it needs a real AI.

## Running it

Prerequisites:

1. A running Scarn API (`bun run dev` serves it on `http://localhost:3001`)
   or a hosted one.
2. `scarn auth login` against that API, as a member with `pipelines:write`
   and `executions:write` on the eval project.
3. A project to spend on the eval, ideally empty; the runner activates the
   three starters in it first (the fixture catalog). Its repository is what
   the designer reads.
4. A machine connected to that project (`scarn work` in a checkout of its
   repository) with an AI configured, so the designer chats have somewhere
   to run.

Then, from `packages/core`:

```sh
SCARN_EVAL_BASE_URL=http://localhost:3001 \
SCARN_EVAL_PROJECT_ID=<project uuid> \
bun run eval:designer                       # every case
bun run eval:designer reuse-ci-triage-on-flaky   # only these case ids
```

`SCARN_EVAL_BASE_URL` falls back to `SCARN_BASE_URL`, then
`https://api.scarn.io`. Each case opens one designer chat, waits up to 15
minutes for its turn, and grades the latest draft. If the first turn ends
on a question with no draft, the runner answers once ("Go with your best
judgement…") and grades what follows. It prints each check and exits
non-zero when any case fails. Every chat stays in the project as a builder
session; nothing is saved (turned on) except the seeded starters.
