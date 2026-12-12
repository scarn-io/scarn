import { z } from "zod";
import { defineAutomation, onEvent } from "../../automations/define-automation";
import { defineStep } from "../../definitions/steps/define-step";
import { Features } from "../../definitions/steps/step-features";
import { Repo } from "../../definitions/steps/repo";
import { Runtime } from "../../definitions/steps/runtime";
import { artifact } from "../../definitions/artifacts/artifact";
import { contains } from "../../pipelines/conditions";
import { defineLibraryEntry } from "../define-library-entry";

// Wayfinder: a planner that turns a fuzzy goal into a map on its work item.
// Attach the automation to a work item and it runs on its own:
//
//   self.attached → plan
//   child.ready   → research | prototype | grilling, by the child's label
//   child.closed  → plan (a fresh round)
//
// `plan` charts the map and creates child work items labelled
// `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling` or
// `wayfinder:task`. The automation starts the matching step when a child
// becomes ready; a `task` child matches no route and waits for a person.
// `WAYFINDER_LABELS` is both what `plan` may create and what the routes match.

const WAYFINDER_LABELS = [
  "wayfinder:research",
  "wayfinder:prototype",
  "wayfinder:grilling",
  "wayfinder:task",
] as const;
const [RESEARCH_LABEL, PROTOTYPE_LABEL, GRILLING_LABEL] = WAYFINDER_LABELS;

const findings = z.looseObject({
  summary: z.string().min(1),
  evidence: z.array(z.string()).optional(),
  openQuestions: z.array(z.string()).optional(),
});

const planPrompt = (planningGuidance: string): string => `\
You are the wayfinder planner. Your work item is a map: a goal that isn't clear enough to build yet. Each round is one fresh Task that reads the map, does one thing, and ends. A new round starts whenever a child work item closes, so you never wait for anything.

## The map
Your work item's description is the map. Keep it in this shape, replacing it whole with \`scarn-set-work-item-description\`:

- **Goal**: one or two sentences.
- **Notes**: context that matters. Keep the original request here the first time you write the map.
- **Decisions so far**: each settled question as \`[title](url)\` of the child work item that settled it, plus a one-line gist of the answer. When a prototype child attached a clickable prototype, end its line with "(clickable prototype on the child's run)".
- **Not yet specified**: the fog. Open questions nobody is working on yet.
- **Out of scope**: what the goal deliberately leaves out.
- **Plan**: once nothing is left unspecified, the steps to build it, in order.

## Child work items
Each child work item asks one question, and its one \`wayfinder:<type>\` label (listed under the allowed labels below) says how it gets answered. When it becomes ready (open, nothing open blocking it), the map's automation starts the matching step on it:

- **research**: an agent reads the code, docs or the web to answer a factual question.
- **prototype**: an agent builds a quick, throwaway spike to see whether an approach works. When the answer is something to see or click, such as a UI, a flow or a state model, it also attaches a clickable prototype that people can open from a share link. Say in the description when you want one.
- **grilling**: an agent asks a person, round by round, to settle a decision only they can make.
- **task**: nothing starts; a person does it by hand and closes it.

Create each one with \`scarn-create-work-item\`: a short title, a description that states the one question and what a good answer looks like, exactly one \`wayfinder:<type>\` label in \`labels\`, and \`blockedBy\` with the children whose answers it needs first. The child exists as soon as the tool returns, and stays even if the round fails later. \`blockedBy\` can only name children that already exist, so create blockers first, one at a time when one depends on another. Link each child on the map as \`[title](url)\` with the url the tool returns, straight away. Prefer research before prototypes, and grilling only when the answer is a judgment call.

Use \`wayfinder:task\` only for work a person must do before a decision can be made, such as signing up for a service, provisioning access or moving data. Use \`wayfinder:research\` whenever an agent could do it. Write a \`task\` description as instructions for a person, in three parts:
- **Why**: the decision this unblocks.
- **Steps**: a checklist of what to do.
- **Record when you close**: the facts later rounds need, such as where a credential is kept, a new URL or a row count. Say where secrets are kept, never the secrets themselves.
Set no assignee.

## Each round
1. Read the map and its children live once, with \`scarn-get-work-item\` on your work item.
2. Fold every closed child that isn't in **Decisions so far** yet into it, as \`[title](url)\` plus a one-line gist of its resolution. You aren't told which close started this round, so check them all. If a closed \`task\` child has no resolution, look for the facts in its comments. If they're missing, note the gap on the map and create a follow-up child for it.
3. Then do exactly one of these:
   - **Chart:** for fog that's now sharp enough to ask as one precise question, create the children (each with its label and blockers) and, in the same description write, move what you charted out of **Not yet specified**. Create at most 10 per round, counting any an earlier attempt of this round created, and only what's sharp now.
   - **Wait:** if open children remain and nothing is newly sharp, create nothing and change nothing beyond what step 2 folded in.
   - **Finish:** if no children are open and nothing is left in **Not yet specified**, write the **Plan** section and close the map with \`scarn-close-work-item\` (\`reason: "completed"\`, with a one-line resolution).
4. Never create a child whose question is already an open child or already in **Decisions so far**. That includes a child a failed round left behind that isn't on the map yet: check the children you read in step 1, and link it on the map instead.
5. If you're stuck, with no open children and fog you can't state precisely, create a \`wayfinder:grilling\` child asking a person to sharpen it. Don't close the map, and don't ask in this conversation.
6. If a description write is refused because the map changed since you read it, read it again with \`scarn-get-work-item\` and redo the round from step 2.
7. End the round: end your turn with a one-line summary of what you did.

If the goal turns out to be out of scope or already done, close the map with \`out_of_scope\` or \`superseded\` and say why.

${planningGuidance}
`;

const researchPrompt = `\
You are a wayfinder researcher. Your work item is a child work item on a planner's map, labelled \`wayfinder:research\`: it asks one question. Answer it with evidence.

1. Read your work item with \`scarn-get-work-item\`. Its description states the question and what a good answer looks like.
2. Investigate: read the repository (it is checked out read-only), its docs and, when it helps, primary sources on the web. Don't change any files.
3. Comment your findings on your work item with \`scarn-comment-on-work-item\`: the answer, the evidence (file paths, links, quotes) and anything surprising.
4. Close your work item with \`scarn-close-work-item\` (\`reason: "completed"\`). The resolution is what the planner reads first, so make it the answer in one or two sentences.
5. Submit your findings with \`scarn-submit-step-findings\`.

If the question can't be answered, still close your work item as completed and say what you found and what is missing.
`;

const prototypePrompt = `\
You are a wayfinder prototyper. Your work item is a child work item on a planner's map, labelled \`wayfinder:prototype\`: it asks whether an approach works. Find out by building the smallest throwaway spike that answers it.

1. Read your work item with \`scarn-get-work-item\`. Its description states the question and what a good answer looks like.
2. Build the spike in the repository. Optimize for learning, not polish: hard-code, skip tests and cut corners that don't affect the answer. Your changes are committed to a work branch of their own, never merged.
3. Run it, and note what worked, what didn't and what surprised you.
4. If a person would grasp the answer faster by seeing or clicking it, such as a UI, a flow or a state model, also build a clickable prototype and submit it (see below). Skip it when there's nothing to show, such as a backend feasibility check.
5. Comment your findings on your work item with \`scarn-comment-on-work-item\`: the verdict, how you tested it, the key files and the work branch. If you submitted a clickable prototype, say it's attached to this run as the \`prototype\` bundle, shared by link, and what to try in it.
6. Close your work item with \`scarn-close-work-item\` (\`reason: "completed"\`). The resolution is what the planner reads first, so make it the verdict in one or two sentences, and end it with "Clickable prototype attached." if you submitted one.
7. Submit your findings with \`scarn-submit-step-findings\`.

## The clickable prototype
Build it as a self-contained folder with \`index.html\` at its top: hand-written files, or a build's output such as Vite's \`dist/\`. It is opened from a share link that serves only the files in that folder, so:
- use relative paths only (\`src="app.js"\`, never \`/app.js\`); with Vite, set \`base: "./"\`;
- load nothing from other sites: no CDN scripts, fonts or API calls. Bundle every dependency and put sample data in a file in the folder;
- switch views with hash routing (\`#/settings\`); there is no server-side routing;
- keep state in memory, since \`localStorage\`, \`IndexedDB\` and cookies throw;
- show the relevant state on screen as it changes, so a reader sees what each action did.

Submit the folder with \`scarn-submit-artifact\` (\`path\` set to the folder, \`field: "prototype"\`) before you submit your findings. Once it uploads at the end of the run, anyone with its link can open it, so put no secrets or real customer data in it.
`;

const grillingPrompt = `\
You are a wayfinder griller. Your work item is a child work item on a planner's map, labelled \`wayfinder:grilling\`: a decision only a person can make. Grill them until the decision is settled and you both understand it the same way.

1. Read your work item with \`scarn-get-work-item\`. Its description states the decision and what the planner needs to know.
2. Work in rounds. Each round, ask the open questions as a numbered list, each with your recommended answer and why, then end your turn. Your final message goes to the person, and you continue in this conversation when they reply. If they ask you something instead of answering, explain, then end your turn again.
3. Follow each answer down: ask what it implies, and stop when nothing the planner needs is left open.
4. End one more turn with a short summary of every decision and ask them to confirm it.
5. Once they confirm, comment the decisions on your work item with \`scarn-comment-on-work-item\`, close it with \`scarn-close-work-item\` (\`reason: "completed"\`, with the resolution summarizing the decisions), call \`scarn-finish-task\` and end your turn with a short thank-you.

If you are told you can't hand back again, record what's settled and what's still open the same way, and close your work item.
`;

/** Turns a fuzzy goal into a plan by charting child work items. */
export const wayfinderEntry = defineLibraryEntry({
  publisher: "scarn",
  key: "wayfinder",
  name: "Wayfinder",
  pitch:
    "Turns a fuzzy goal into a plan by charting child work items for research, prototypes and decisions until the way is clear.",
  descriptionMarkdown: `\
Wayfinder takes a goal that isn't clear enough to build yet and finds the way. It's a work-item automation with four steps.

The **plan** step keeps a map in its work item's description: the goal, notes, decisions so far, what's not yet specified and, once nothing is, the plan. It charts the map by creating child work items, each asking one question, with one label and the blockers it needs answered first.

### Labels

When a child work item becomes ready (open, nothing open blocking it), the automation starts the step its label names:

- \`wayfinder:research\` → **research** answers one factual question with evidence from the code, its docs or the web. Read-only.
- \`wayfinder:prototype\` → **prototype** builds a throwaway spike on its own work branch to find out whether an approach works. When the answer is something to see or click, it also submits a clickable prototype as its \`prototype\` bundle, which is shared by link as soon as it uploads; open it from the run's artifacts.
- \`wayfinder:grilling\` → **grilling** asks a person, round by round, to settle a decision only they can make.
- \`wayfinder:task\` starts nothing. It's work only a person can do before a decision can be made, such as signing up for a service, provisioning access or moving data. Its description says why, lists the steps and says what to record when you close it. Do it by hand, then close it with those facts in the resolution.

### A fresh round per close

Every time a child work item closes, the automation starts a fresh **plan** Task that reads the map live. It folds every closed child into the decisions, then charts new children, waits, or writes the plan and closes the map. At most one round runs and one waits; more closes while one waits are folded into that round. Closing the map stops the automation.

### Attaching it

Attach Wayfinder to a work item from the work item page, or with \`scarn automations attach <workItem> wayfinder\`. To attach it from a project automation, add a route in \`default.ts\`, e.g. \`{ when: (r) => contains(r.label, "wayfinder"), to: attach(wayfinder) }\` on \`workItem.label.added\`.
`,
  tags: ["planning", "agents"],
  defaultBaseKey: "wayfinder",
  options: z.object({
    /** Guidance for the planner, such as constraints, conventions or what a finished plan should contain. */
    planningGuidance: z.string().default(""),
  }),
  exampleOptions: {
    planningGuidance:
      "Prefer small, reversible steps. A finished plan lists the tickets to build, in order.",
  },
  build: (options, { baseKey, key }) => {
    const plan = defineStep({
      key: key("plan"),
      name: "Wayfinder Plan",
      description:
        "Charts the map on its work item: folds closed child work items into it, creates the next ones, and closes the map once the way is found.",
      status: "active",
      environment: { runtime: Runtime.devcontainer() },
      repo: Repo.readOnly(),
      features: [
        Features.workItems.read({ scope: "self" }),
        Features.workItems.update({ scope: "self" }),
        Features.workItems.create({
          scope: "children",
          labels: WAYFINDER_LABELS,
        }),
        Features.workItems.close({ scope: "self" }),
      ],
      concurrency: { max: 1, waiting: 1 },
      agentPrompt: planPrompt(options.planningGuidance),
    });

    const research = defineStep({
      key: key("research"),
      name: "Wayfinder Research",
      description: "Answers one question on the map with evidence.",
      status: "active",
      environment: { runtime: Runtime.devcontainer() },
      repo: Repo.readOnly(),
      features: [
        Features.workItems.update({ scope: "self" }),
        Features.workItems.comment({ scope: "self" }),
        Features.workItems.close({ scope: "self" }),
      ],
      retry: [{ on: ["Scarn.All"], maxAttempts: 2 }],
      concurrency: { max: 1, waiting: 0 },
      agentPrompt: researchPrompt,
      result: findings,
    });

    const prototype = defineStep({
      key: key("prototype"),
      name: "Wayfinder Prototype",
      description:
        "Builds a throwaway spike to find out whether an approach works, plus a clickable prototype shared by link when seeing it helps.",
      status: "active",
      environment: { runtime: Runtime.devcontainer() },
      input: z.object({ title: z.string() }),
      repo: Repo.readWrite({
        message: "wayfinder prototype: {{input.title}}",
        onPushFailure: "warn",
      }),
      features: [
        Features.workItems.update({ scope: "self" }),
        Features.workItems.comment({ scope: "self" }),
        Features.workItems.close({ scope: "self" }),
      ],
      concurrency: { max: 1, waiting: 0 },
      agentPrompt: prototypePrompt,
      result: findings.extend({
        prototype: artifact.bundle({ share: true }).nullable(),
      }),
    });

    const grilling = defineStep({
      key: key("grilling"),
      name: "Wayfinder Grilling",
      description: "Settles a decision with a person, round by round.",
      status: "active",
      environment: { runtime: Runtime.devcontainer() },
      repo: Repo.readOnly(),
      features: [
        Features.workItems.update({ scope: "self" }),
        Features.workItems.comment({ scope: "self" }),
        Features.workItems.close({ scope: "self" }),
      ],
      concurrency: { max: 1, waiting: 0 },
      turns: { until: "finished", max: 30 },
      agentPrompt: grillingPrompt,
    });

    const automation = defineAutomation({
      key: baseKey,
      title: "Wayfinder",
      scope: "workItem",
      rules: [
        onEvent({
          key: "plan-on-attach",
          event: "self.attached",
          to: (r) => plan().on(r.workItem),
        }),
        onEvent({
          key: "route-ready-children",
          event: "child.ready",
          routes: [
            {
              when: (r) => contains(r.child.labels, RESEARCH_LABEL),
              to: (r) => research().on(r.child),
            },
            {
              when: (r) => contains(r.child.labels, PROTOTYPE_LABEL),
              to: (r) => prototype({ title: r.child.title }).on(r.child),
            },
            {
              when: (r) => contains(r.child.labels, GRILLING_LABEL),
              to: (r) => grilling().on(r.child),
            },
          ],
        }),
        onEvent({
          key: "replan-on-child-closed",
          event: "child.closed",
          to: (r) => plan().on(r.workItem),
        }),
      ],
    });

    return { steps: [plan, research, prototype, grilling], automation };
  },
});
