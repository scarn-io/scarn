/**
 * The zod schema for pipeline JSON documents (schema version 1) and the JSON
 * Schema exported from it.
 *
 * The schema checks structure only. Features that are in the format but not
 * in v1 (retry delays, wait timeouts, pipeline timeouts, event/timer waits,
 * routing to another pipeline) are accepted here and rejected by the
 * validator, so their errors carry a clear "not supported in v1" message.
 */
import { z } from "zod";
import {
  environmentInputBindingsSchema,
  environmentNameSchema,
} from "../../environment";
import type { JsonSchemaObject } from "./json";
import {
  argValueSchema,
  conditionSchema,
  jsonValueSchema,
  scalarArgSchema,
} from "./condition-schema";

export const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const nodeIdSchema = z
  .string()
  .regex(
    NODE_ID_PATTERN,
    "Node ids may only contain letters, digits, '_' and '-'",
  );

export const toleratedFailuresSchema = z
  .union([
    z.strictObject({ count: z.int().nonnegative() }),
    z.strictObject({ percent: z.number().min(0).max(100) }),
  ])
  .meta({
    id: "ToleratedFailures",
    description:
      "How many item lanes may fail before the run fails: a count or a percentage.",
  });

export const eachSchema = z
  .strictObject({
    over: z
      .string()
      .min(1)
      .describe("A reference to the list to fan out over."),
    maxConcurrency: z.int().positive().optional(),
    toleratedFailures: toleratedFailuresSchema
      .optional()
      .describe(
        "How many item lanes may fail before the run fails. Defaults to `{ count: 0 }`.",
      ),
  })
  .meta({
    id: "Each",
    description: "Runs the route once per item of a list, each as a lane.",
  });

const routeShape = {
  when: conditionSchema.optional(),
  to: nodeIdSchema,
  pipeline: z.string().min(1).optional(),
  args: z.record(z.string().min(1), argValueSchema).optional(),
  each: eachSchema.optional(),
  partial: z
    .literal(true)
    .optional()
    .describe("Ends the lane by contributing these args to the merge at `to`."),
  label: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe(
      "Names the route for the people and tools that pick it. Unique within a `next`.",
    ),
  overridable: z
    .literal(true)
    .optional()
    .describe("Lets a person overrule the visit onto this route."),
};

function noPartialWithEach(
  route: { each?: unknown; partial?: true },
  ctx: z.core.$RefinementCtx,
): void {
  if (route.each !== undefined && route.partial !== undefined) {
    ctx.addIssue({
      code: "custom",
      message: 'A route can\'t have both "each" and "partial"',
      path: ["partial"],
    });
  }
}

export const routeSchema = z
  .strictObject(routeShape)
  .superRefine(noPartialWithEach)
  .meta({
    id: "Route",
    description:
      "A transition to node `to`, taken when `when` holds (always without it), passing `args`.",
  });

export const otherwiseSchema = z
  .strictObject(routeShape)
  .omit({ when: true })
  .superRefine(noPartialWithEach)
  .meta({
    id: "Otherwise",
    description: "The route taken when no route matched. It has no `when`.",
  });

export const startSchema = z
  .strictObject(routeShape)
  .omit({ partial: true, label: true, overridable: true })
  .meta({
    id: "Start",
    description:
      "The pipeline's first route. It can't split or merge, and has no visit to overrule.",
  });

/**
 * How a node picks its routes: `"first"` (the default) takes the first
 * match, `"all"` takes every match, each as a lane.
 */
export const MATCH_MODES = ["first", "all"] as const;

export const nextSchema = z
  .strictObject({
    match: z.enum(MATCH_MODES).optional(),
    routes: z.array(routeSchema).min(1),
    otherwise: otherwiseSchema.optional(),
    overridable: z
      .literal(true)
      .optional()
      .describe(
        'Makes every route of this `next` overridable, except unconditional routes under `match: "all"`.',
      ),
  })
  .meta({
    id: "Next",
    description:
      'Where a node goes when it finishes: its routes in order, and `otherwise`. `match: "first"` (the default) takes the first match, `"all"` every match, each as a lane.',
  });

export const retrySchema = z
  .strictObject({
    on: z.array(z.string().min(1)).min(1),
    maxAttempts: z
      .int()
      .positive()
      .describe(
        "Total attempts per turn, including the first; `1` never retries.",
      ),
    intervalSeconds: z.number().nonnegative().optional(),
    backoffRate: z.number().positive().optional(),
    maxDelaySeconds: z.number().nonnegative().optional(),
  })
  .meta({
    id: "Retry",
    description: "Retries the step when it fails with one of the errors `on`.",
  });

export const catchSchema = z
  .strictObject({
    on: z.array(z.string().min(1)).min(1),
    to: nodeIdSchema,
    pipeline: z.string().min(1).optional(),
    args: z.record(z.string().min(1), argValueSchema).optional(),
  })
  .meta({
    id: "Catch",
    description:
      "Goes to node `to` when the node fails with one of the errors `on`.",
  });

export const nodeEnvironmentSchema = z
  .strictObject({
    name: environmentNameSchema,
    inputs: environmentInputBindingsSchema.optional(),
  })
  .meta({
    id: "NodeEnvironment",
    description:
      "The named environment a step node runs its step in, and its input bindings.",
  });

export const stepNodeSchema = z
  .strictObject({
    kind: z.literal("step"),
    title: z.string().optional(),
    step: z.string().min(1),
    next: nextSchema.optional(),
    retry: z.array(retrySchema).optional(),
    catch: z.array(catchSchema).optional(),
    timeoutSeconds: z.int().positive().optional(),
    heartbeatSeconds: z.int().positive().optional(),
    maxRuns: z.int().positive().optional(),
    maxTurns: z
      .int()
      .nonnegative()
      .optional()
      .describe(
        "Overrides the step's `turns.max`: how many times one visit may hand the floor to a person. Only for a step with `turns`; omitted means the step's own max.",
      ),
    conversation: z
      .strictObject({ key: scalarArgSchema })
      .optional()
      .describe(
        'Names the conversation the step\'s Tasks write to: `key` is a reference resolving to a string (or a `{ "value": ... }` string literal), resolved when the visit is entered. Visits with the same key in one project share one conversation and take turns in it.',
      ),
    environment: nodeEnvironmentSchema
      .optional()
      .describe(
        "Runs the step's Tasks in this named environment instead of the step's own, with these input bindings in place of the step's. Only for a step whose environment is named (or the repo default); a Task's override at start still wins.",
      ),
  })
  .meta({ id: "StepNode", description: "A node that runs a step." });

/** Whether a decision action needs a body. A missing `body` means `"optional"`. */
export const DECISION_BODY_MODES = ["optional", "required"] as const;

export const decisionActionSchema = z
  .strictObject({
    key: z.string().min(1),
    label: z.string().min(1),
    body: z.enum(DECISION_BODY_MODES).optional(),
  })
  .meta({
    id: "DecisionAction",
    description:
      'One choice a `decision` wait offers, in button order. A missing `body` means `"optional"`.',
  });

export const waitNodeSchema = z
  .strictObject({
    kind: z.literal("wait"),
    title: z.string().optional(),
    for: z.enum(["decision", "reply", "event", "timer"]),
    actions: z
      .array(decisionActionSchema)
      .optional()
      .describe(
        "The actions of a `decision` wait; not allowed on other waits.",
      ),
    next: nextSchema.optional(),
    catch: z.array(catchSchema).optional(),
    timeoutSeconds: z.int().positive().optional(),
    maxRuns: z.int().positive().optional(),
  })
  .meta({
    id: "WaitNode",
    description: "A node that waits for a person: a decision or a reply.",
  });

export const succeedNodeSchema = z
  .strictObject({
    kind: z.literal("succeed"),
    title: z.string().optional(),
  })
  .meta({ id: "SucceedNode", description: "Ends the run successfully." });

export const failNodeSchema = z
  .strictObject({
    kind: z.literal("fail"),
    title: z.string().optional(),
    error: z.string().min(1).optional(),
    cause: z.string().optional(),
  })
  .meta({ id: "FailNode", description: "Ends the run with an error." });

export const nodeSchema = z
  .discriminatedUnion("kind", [
    stepNodeSchema,
    waitNodeSchema,
    succeedNodeSchema,
    failNodeSchema,
  ])
  .meta({ id: "PipelineNode", description: "A node of a pipeline." });

/** A JSON Schema object, kept as written. */
const jsonSchemaObjectSchema = z.record(
  z.string(),
  jsonValueSchema,
) as unknown as z.ZodType<JsonSchemaObject>;

export const pipelineDocumentSchema = z
  .strictObject({
    $schema: z.string().optional(),
    schemaVersion: z.literal(1),
    key: z.string().min(1),
    title: z.string().optional(),
    inputSchema: jsonSchemaObjectSchema
      .optional()
      .describe(
        "The JSON Schema of the input a run is started with, read as `run.input.*`. Omitted means `{}`: the pipeline takes no input.",
      ),
    outputSchema: jsonSchemaObjectSchema
      .optional()
      .describe(
        "The JSON Schema of the run's output. Every transition into a `succeed` node then passes args, which are the output. Omitted means the pipeline produces no output, and `succeed` takes no args.",
      ),
    timeoutSeconds: z.int().positive().optional(),
    start: startSchema,
    nodes: z.record(nodeIdSchema, nodeSchema),
  })
  .meta({
    id: "PipelineDocument",
    description:
      "A pipeline JSON document (schema version 1): its input and output, its first route and its nodes.",
  });

export type Each = z.infer<typeof eachSchema>;
export type ToleratedFailures = z.infer<typeof toleratedFailuresSchema>;
export type Route = z.infer<typeof routeSchema>;
export type Otherwise = z.infer<typeof otherwiseSchema>;
export type Start = z.infer<typeof startSchema>;
export type Next = z.infer<typeof nextSchema>;
export type MatchMode = (typeof MATCH_MODES)[number];
export type Retry = z.infer<typeof retrySchema>;
export type Catch = z.infer<typeof catchSchema>;
export type NodeEnvironment = z.infer<typeof nodeEnvironmentSchema>;
export type StepNode = z.infer<typeof stepNodeSchema>;
export type WaitNode = z.infer<typeof waitNodeSchema>;
export type DecisionAction = z.infer<typeof decisionActionSchema>;
export type DecisionBody = (typeof DECISION_BODY_MODES)[number];
export type SucceedNode = z.infer<typeof succeedNodeSchema>;
export type FailNode = z.infer<typeof failNodeSchema>;
export type PipelineNode = z.infer<typeof nodeSchema>;
export type PipelineDocument = z.infer<typeof pipelineDocumentSchema>;

/** The JSON Schema for pipeline documents, for editors and external tools. */
export function pipelineDocumentJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(pipelineDocumentSchema, { io: "input" });
}
