import type {
  ConditionRecord,
  JsonValue,
  MissingArg,
} from "@scarn/shared-core/pipelines";

/** The engine's named error, stored in `error_json` on visits and runs. */
export interface EngineError {
  name: string;
  message: string;
  cause?: JsonValue;
}

/**
 * How a visit was entered. `index` is the route or catch index, 0 for
 * `start`, `otherwise` and `merge` (a merge node entered once its lanes
 * arrived).
 */
export interface VisitTransition {
  kind: "start" | "route" | "otherwise" | "catch" | "merge";
  index: number;
}

export interface CheckedTransition {
  index: number;
  when: ConditionRecord | null;
  matched: boolean;
}

export type RoutingNote =
  | { kind: "branch_ambiguous"; branches: (string | null)[] }
  | { kind: "questions_dropped"; asked: number; dropped: number }
  | { kind: "question_cut"; length: number; limit: number };

/** `routing_json`: the `when` conditions checked, the routes taken (empty: the path ended), and branch notes. */
export interface Routing {
  checked?: CheckedTransition[];
  taken?: VisitTransition[] | null;
  notes?: RoutingNote[];
  /** A person's overrules of `taken`, oldest first. */
  overrules?: RouteOverrule[];
}

/** A person changing which routes a visit took, with a reason. The result stays as it was. */
export interface RouteOverrule {
  /** What was taken before; empty when the path had ended. */
  from: VisitTransition[];
  to: VisitTransition[];
  byUserId: string;
  at: string;
  reason: string;
  /** The args the person accepted as missing. */
  missingArgs: MissingArg[];
}
