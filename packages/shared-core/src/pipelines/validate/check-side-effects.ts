/**
 * Gated side effects (decision 16): a step with side effects should run only
 * after a person chose to go on at a `decision` wait. A step the run can
 * reach from the start without a decision is valid but warned about
 * (`PIPELINE_UNGATED_SIDE_EFFECT`). A decision wait gates only its routes:
 * its `catch` (when it fails) is taken with nobody having decided.
 */
import { jsonPointer } from "@scarn/sdk/contracts/pipeline-document";
import type { ValidationContext } from "./context";
import type { Edge } from "./graph";
import type { ValidationWarning } from "./types";

function passesDecision(ctx: ValidationContext, edge: Edge): boolean {
  if (edge.from === null || edge.kind === "catch") {
    return false;
  }
  const node = ctx.graph.nodes[edge.from];
  return node?.kind === "wait" && node.for === "decision";
}

/** Nodes the run can reach from the start without a person deciding. */
function ungatedNodes(ctx: ValidationContext): Set<string> {
  const seen = new Set<string>();
  const queue: (string | null)[] = [null];
  while (queue.length > 0) {
    const current = queue.shift() as string | null;
    for (const edge of ctx.graph.outgoing.get(current) ?? []) {
      if (seen.has(edge.to) || passesDecision(ctx, edge)) {
        continue;
      }
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return seen;
}

/** Warns about steps with side effects the run can reach without a decision. */
export function sideEffectWarnings(
  ctx: ValidationContext,
): ValidationWarning[] {
  const ungated = ungatedNodes(ctx);
  return Object.entries(ctx.document.nodes).flatMap(
    ([id, node]): ValidationWarning[] => {
      if (
        node.kind !== "step" ||
        !ungated.has(id) ||
        ctx.steps[node.step]?.sideEffects !== true
      ) {
        return [];
      }
      return [
        {
          code: "PIPELINE_UNGATED_SIDE_EFFECT",
          path: jsonPointer(["nodes", id]),
          message: `"${id}" runs step "${node.step}", which has side effects, and the run can reach it without a person deciding`,
          hint: 'Put a "decision" wait before it',
        },
      ];
    },
  );
}
