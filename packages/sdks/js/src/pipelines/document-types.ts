/**
 * Names for parts of the generated pipeline document types that the OpenAPI
 * spec doesn't name on its own.
 */
import type { ConditionDocument, DecisionAction } from "../generated/types.gen";

export type ConditionOperator = NonNullable<ConditionDocument["op"]>;
export type ComputedFunction = "sum" | "avg" | "min" | "max" | "count";
export type DecisionBody = NonNullable<DecisionAction["body"]>;
