/**
 * Keyed conversations: a step's `conversation.key` must resolve to a string,
 * read from the run's input, the step's own input, or a string literal. Two
 * steps that can run in parallel lanes of one run with the same key take
 * turns in its conversation, which is valid but rarely meant, so it's a
 * warning (`PIPELINE_CONVERSATION_KEY_PARALLEL`).
 */
import {
  jsonPointer,
  type StepNode,
} from "@scarn/sdk/contracts/pipeline-document";
import type { Site, ValidationContext } from "./context";
import { onlyTypes } from "./json-schema";
import { resolveReferenceSchema } from "./reference-schema";
import { describeSchema } from "./schema-relations";
import type { ValidationWarning } from "./types";

type ConversationKey = NonNullable<StepNode["conversation"]>["key"];

function keyedSteps(ctx: ValidationContext): [string, ConversationKey][] {
  return Object.entries(ctx.document.nodes).flatMap(
    ([id, node]): [string, ConversationKey][] =>
      node.kind === "step" && node.conversation !== undefined
        ? [[id, node.conversation.key]]
        : [],
  );
}

/** Checks each `conversation.key` resolves to a string. */
export function checkConversationKeys(ctx: ValidationContext): void {
  for (const [id, key] of keyedSteps(ctx)) {
    const pointer = ["nodes", id, "conversation", "key"];
    if (typeof key !== "string") {
      if (typeof key.value !== "string") {
        ctx.errors.push({
          code: "type_mismatch",
          path: jsonPointer(pointer),
          message: `A conversation key must be a string, but "${id}"'s is ${JSON.stringify(key.value)}`,
          hint: 'Use a string literal, or a reference such as "run.input.<field>"',
        });
      }
      continue;
    }
    const site: Site = {
      sourceId: id,
      kind: "conversation",
      allowed: new Set(["runInput", "input"]),
      useScope: ctx.splits.scopes.get(id) ?? [],
    };
    const schema = resolveReferenceSchema(ctx, site, key, pointer);
    if (schema !== null && !onlyTypes(schema, ["string"])) {
      ctx.errors.push({
        code: "type_mismatch",
        path: jsonPointer(pointer),
        message: `A conversation key must be a string, but "${key}" is ${describeSchema(schema)}`,
        hint: "Key the conversation by a string field",
      });
    }
  }
}

/** The routes of the split at `level` of `nodeId`'s scope that its lanes can come from. */
function originsAt(
  ctx: ValidationContext,
  nodeId: string,
  level: number,
): readonly string[] {
  const scope = ctx.splits.scopes.get(nodeId) ?? [];
  if (level === scope.length - 1) {
    return ctx.splits.origins.get(nodeId) ?? [];
  }
  const nested = ctx.splits.splits.get(scope[level + 1] ?? "");
  return nested === undefined ? [] : originsAt(ctx, nested.node, level);
}

/**
 * Whether one run can be at `a` and `b` at once: they share an `each`
 * split (two items' lanes), or their lanes of a shared `match: "all"`
 * split come from different routes. Lanes that share a route (one runs
 * before the other in that lane, or a partial merge joined them) are
 * compared at the next split in.
 */
function canRunInParallel(
  ctx: ValidationContext,
  a: string,
  b: string,
): boolean {
  const scopeA = ctx.splits.scopes.get(a) ?? [];
  const scopeB = ctx.splits.scopes.get(b) ?? [];
  for (let level = 0; level < Math.min(scopeA.length, scopeB.length); level++) {
    const id = scopeA[level];
    if (id === undefined || id !== scopeB[level]) {
      return false;
    }
    if (ctx.splits.splits.get(id)?.kind === "each") {
      return true;
    }
    const fromB = originsAt(ctx, b, level);
    const shareALane = originsAt(ctx, a, level).some((route) =>
      fromB.includes(route),
    );
    if (!shareALane) {
      return true;
    }
  }
  return false;
}

function keyText(key: ConversationKey): string {
  return typeof key === "string" ? key : JSON.stringify(key.value);
}

/**
 * Whether the key means the same value wherever it's used in a run: a
 * literal or `run.input.*`. An `input.*` key can differ per lane (the usual
 * way to give each item its own conversation), so it never warns.
 */
function isRunWide(key: ConversationKey): boolean {
  return (
    typeof key !== "string" || key === "run.input" || key.startsWith("run.input.")
  );
}

/** Warns about steps that can run in parallel lanes with the same key. */
export function conversationKeyWarnings(
  ctx: ValidationContext,
): ValidationWarning[] {
  const keyed = keyedSteps(ctx).filter(
    ([id, key]) => ctx.splits.scopes.has(id) && isRunWide(key),
  );
  const warnings: ValidationWarning[] = [];
  keyed.forEach(([b, keyB], index) => {
    for (const [a, keyA] of keyed.slice(0, index + 1)) {
      if (keyText(keyA) !== keyText(keyB) || !canRunInParallel(ctx, a, b)) {
        continue;
      }
      warnings.push({
        code: "PIPELINE_CONVERSATION_KEY_PARALLEL",
        path: jsonPointer(["nodes", b, "conversation", "key"]),
        message:
          a === b
            ? `"${b}" can run in parallel lanes with itself, keyed by "${keyText(keyB)}" each time, so its visits will take turns in one conversation`
            : `"${a}" and "${b}" can run in parallel lanes with the same conversation key "${keyText(keyB)}", so their visits will take turns in one conversation`,
        hint: "Give each lane its own key, or run the steps one after the other",
      });
    }
  });
  return warnings;
}
