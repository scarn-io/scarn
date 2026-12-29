/** Conversation keys for integration rules, including explicit string concatenation. */
import { TAG } from "../brands";
import {
  isIntegrationEvent,
  type AutomationEvent,
} from "../contracts/automation-document";
import { compileArg } from "../pipelines/compile-args";
import {
  attempt,
  issue,
  type CompileState,
  type Segment,
} from "../pipelines/compile-state";
import { AuthoringError } from "../pipelines/errors";
import type { Ref } from "../pipelines/ref-types";
import { refData, withOwners } from "../pipelines/refs";
import type { SourceSite } from "../pipelines/source";

export interface ConversationConcat {
  readonly [TAG]: "conversation_concat";
  readonly parts: readonly (string | Ref<string | null>)[];
}

/** Concatenates literal text and string references into a conversation key. */
export function concat(
  ...parts: readonly (string | Ref<string | null>)[]
): ConversationConcat {
  return Object.freeze({ [TAG]: "conversation_concat" as const, parts });
}

function compileKey(
  name: string,
  // eslint-disable-next-line local/no-unknown-parameter-type -- validates author callbacks at the compilation boundary
  value: unknown,
): object | string {
  if (typeof value === "string" || refData(value) !== undefined) {
    return compileArg(name, value as string | object);
  }
  if (
    typeof value === "object" &&
    value !== null &&
    TAG in value &&
    value[TAG] === "conversation_concat" &&
    "parts" in value &&
    Array.isArray(value.parts)
  ) {
    return {
      concat: value.parts.map(
        (
          // eslint-disable-next-line local/no-unknown-parameter-type -- validates untyped concat inputs
          part: unknown,
        ) => {
          if (typeof part !== "string" && refData(part) === undefined) {
            throw new AuthoringError(
              "AUTOMATION_CONVERSATION_INVALID",
              "concat takes only strings and string references",
            );
          }
          return compileArg(name, part as string | object);
        },
      ),
    };
  }
  throw new AuthoringError(
    "AUTOMATION_CONVERSATION_INVALID",
    `${name} must return a string, a string reference, or concat(...)`,
  );
}

/**
 * Compiles an event key spec (a string, or `(r) => string | ref | concat(...)`)
 * into a key expression; reports failures at `pointer`.
 */
export function compileEventKey(
  name: string,
  state: CompileState,
  // eslint-disable-next-line local/no-unknown-parameter-type -- validates author callbacks at the compilation boundary
  spec: unknown,
  context: object,
  site: SourceSite | null,
  pointer: readonly Segment[],
): object | string | undefined {
  return attempt(state, pointer, site, () =>
    withOwners([context], () =>
      compileKey(
        name,
        typeof spec === "function"
          ? (spec as (r: object) => unknown)(context)
          : spec,
      ),
    ),
  );
}

export function compileConversation(
  state: CompileState,
  event: AutomationEvent,
  // eslint-disable-next-line local/no-unknown-parameter-type -- validates author callbacks at the compilation boundary
  spec: unknown,
  context: object,
  site: SourceSite | null,
  base: readonly Segment[],
): Record<string, unknown> {
  if (spec === undefined) return {};
  const pointer = [...base, "conversation", "key"];
  if (!isIntegrationEvent(event)) {
    issue(state, site, pointer, "only integration rules take conversation");
    return {};
  }
  const key = compileEventKey(
    "conversation",
    state,
    spec,
    context,
    site,
    pointer,
  );
  return key === undefined ? {} : { conversation: { key } };
}
