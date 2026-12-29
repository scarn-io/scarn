/**
 * The pipeline document's value grammar: JSON values, args (a reference
 * string, a literal or a list) and conditions.
 */
import { z } from "zod";
import {
  CONDITION_OPERATORS,
  COMPUTED_FUNCTIONS,
} from "../conditions/operators";
import type { JsonValue } from "./json";

export const jsonValueSchema: z.ZodType<JsonValue> = z
  .lazy(() =>
    z.union([
      z.string(),
      z.number(),
      z.boolean(),
      z.null(),
      z.array(jsonValueSchema),
      z.record(z.string(), jsonValueSchema),
    ]),
  )
  .meta({ id: "JsonValue", description: "Any JSON value." });

export const literalSchema = z
  .strictObject({ value: jsonValueSchema })
  .meta({ id: "LiteralArg", description: "A literal value, as written." });

export const scalarArgSchema = z.union([z.string().min(1), literalSchema]);

export const listSchema = z
  .strictObject({ list: z.array(scalarArgSchema) })
  .meta({
    id: "ListArg",
    description:
      "An array built from references and literals, one element each.",
  });

export const argValueSchema = z
  .union([z.string().min(1), literalSchema, listSchema])
  .meta({
    id: "ArgValue",
    description:
      'A reference string, `{ "value": ... }` for a literal, or `{ "list": [...] }`.',
  });

export const computedSourceSchema = z
  .union([
    z.array(z.string().min(1)).min(1),
    z.strictObject({
      path: z.string().min(1),
      field: z.string().min(1).optional(),
      get where() {
        return conditionSchema.optional();
      },
    }),
  ])
  .meta({
    id: "ComputedSource",
    description:
      "What a computed function (`sum`, `avg`, ...) reads: a list of references, or a list path with an optional field and filter.",
  });

/**
 * One condition, as a pipeline or automation document stores it. All keys
 * are optional at the structural level; which combinations are allowed (one
 * left side, `value` xor `ref`, `where` only with list operators, ...) is
 * checked by the refinement below so errors point at the exact key instead
 * of an opaque union failure.
 */
export interface ConditionDocument {
  all?: ConditionDocument[];
  any?: ConditionDocument[];
  not?: ConditionDocument;
  path?: string;
  sum?: ComputedSource;
  avg?: ComputedSource;
  min?: ComputedSource;
  max?: ComputedSource;
  count?: ComputedSource;
  weights?: number[];
  op?: ConditionOperator;
  value?: JsonValue;
  ref?: string;
  where?: ConditionDocument;
}

export type ComputedSource =
  string[] | { path: string; field?: string; where?: ConditionDocument };

export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];
export type ComputedFunction = (typeof COMPUTED_FUNCTIONS)[number];

const LIST_OPS = new Set<string>(["some", "every", "none"]);
const UNARY_OPS = new Set<string>(["exists", "isEmpty"]);

export const conditionSchema: z.ZodType<ConditionDocument> = z
  .strictObject({
    get all() {
      return z.array(conditionSchema).min(1).optional();
    },
    get any() {
      return z.array(conditionSchema).min(1).optional();
    },
    get not() {
      return conditionSchema.optional();
    },
    path: z.string().min(1).optional(),
    sum: computedSourceSchema.optional(),
    avg: computedSourceSchema.optional(),
    min: computedSourceSchema.optional(),
    max: computedSourceSchema.optional(),
    count: computedSourceSchema.optional(),
    weights: z.array(z.number()).min(1).optional(),
    op: z.enum(CONDITION_OPERATORS).optional(),
    value: jsonValueSchema.optional(),
    ref: z.string().min(1).optional(),
    get where() {
      return conditionSchema.optional();
    },
  })
  .superRefine((condition, ctx) => {
    const combinators = (["all", "any", "not"] as const).filter(
      (key) => condition[key] !== undefined,
    );
    const lefts = (["path", ...COMPUTED_FUNCTIONS] as const).filter(
      (key) => condition[key] !== undefined,
    );
    if (combinators.length > 0) {
      const extras = Object.keys(condition).filter(
        (key) => key !== combinators[0],
      );
      if (combinators.length > 1 || extras.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `A condition with "${String(combinators[0])}" can't have other keys (found ${[...combinators.slice(1), ...extras].map((key) => `"${key}"`).join(", ")})`,
        });
      }
      return;
    }
    if (lefts.length !== 1) {
      ctx.addIssue({
        code: "custom",
        message:
          lefts.length === 0
            ? 'A condition needs exactly one of "path", "sum", "avg", "min", "max", "count", or a combinator "all", "any", "not"'
            : `A condition can have only one of ${lefts.map((key) => `"${key}"`).join(", ")}`,
      });
      return;
    }
    if (condition.op === undefined) {
      ctx.addIssue({
        code: "custom",
        message: 'A condition needs "op"',
        path: ["op"],
      });
      return;
    }
    const isList = LIST_OPS.has(condition.op);
    const isUnary = UNARY_OPS.has(condition.op);
    if (isList && condition.where === undefined) {
      ctx.addIssue({
        code: "custom",
        message: `"${condition.op}" needs a "where" condition`,
        path: ["where"],
      });
    }
    if (!isList && condition.where !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: `"where" is only allowed with "some", "every" or "none", not "${condition.op}"`,
        path: ["where"],
      });
    }
    const hasValue = condition.value !== undefined;
    const hasRef = condition.ref !== undefined;
    if ((isList || isUnary) && (hasValue || hasRef)) {
      ctx.addIssue({
        code: "custom",
        message: `"${condition.op}" takes no "value" or "ref"`,
        path: [hasValue ? "value" : "ref"],
      });
    }
    if (!isList && !isUnary && hasValue === hasRef) {
      ctx.addIssue({
        code: "custom",
        message: `"${condition.op}" needs exactly one of "value" or "ref"`,
      });
    }
    if (condition.weights !== undefined && condition.avg === undefined) {
      ctx.addIssue({
        code: "custom",
        message: '"weights" is only allowed with "avg"',
        path: ["weights"],
      });
    }
  })
  .meta({
    id: "ConditionDocument",
    description:
      "A condition: a combinator (`all`, `any`, `not`), or one left side (`path` or a computed function) with `op` and, for comparisons, exactly one of `value` or `ref`. List operators (`some`, `every`, `none`) take a `where` condition instead.",
  });

export type ArgValue = z.infer<typeof argValueSchema>;
export type ListArg = z.infer<typeof listSchema>;
