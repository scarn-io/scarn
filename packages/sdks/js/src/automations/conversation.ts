/** Conversation keys for integration rules, including explicit string concatenation. */
import type { AutomationEvent } from "../contracts/automation-document";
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
  readonly _tag: "conversation_concat";
  readonly parts: readonly (string | Ref<string | null>)[];
}

/** Concatenates literal text and string references into a conversation key. */
export function concat(
  ...parts: readonly (string | Ref<string | null>)[]
): ConversationConcat {
  return Object.freeze({ _tag: "conversation_concat", parts });
}

function compileKey(
  // eslint-disable-next-line local/no-unknown-parameter-type -- validates author callbacks at the compilation boundary
  value: unknown,
): object | string {
  if (typeof value === "string" || refData(value) !== undefined) {
    return compileArg("conversation", value as string | object);
  }
  if (
    typeof value === "object" &&
    value !== null &&
    "_tag" in value &&
    value._tag === "conversation_concat" &&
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
              "concat takes only strings and string references",
            );
          }
          return compileArg("conversation", part as string | object);
        },
      ),
    };
  }
  throw new AuthoringError(
    "conversation must return a string, a string reference, or concat(...)",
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
  if (!event.startsWith("integrations.github.")) {
    issue(
      state,
      site,
      pointer,
      "only GitHub integration rules take conversation",
    );
    return {};
  }
  const key = attempt(state, pointer, site, () =>
    withOwners([context], () =>
      compileKey(
        typeof spec === "function"
          ? (spec as (r: object) => unknown)(context)
          : spec,
      ),
    ),
  );
  return key === undefined ? {} : { conversation: { key } };
}
