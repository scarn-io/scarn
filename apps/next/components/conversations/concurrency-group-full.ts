/**
 * The 409 `Scarn.ConcurrencyGroupFull` a message gets when the follow-up it
 * would start can't join a full concurrency group (decision 18 of
 * `docs/plans/conversations-never-end.md`): the group, and the Tasks in it
 * with whether each runs or waits and its page relative to the project.
 */
import { z } from "zod";
import { apiErrorCode, apiErrorMeta } from "@/app/_lib/api-error";

export const CONCURRENCY_GROUP_FULL = "Scarn.ConcurrencyGroupFull";

export type GroupFullHolder = {
  taskId: string;
  name: string | null;
  state: "running" | "waiting";
  /** Relative to the project, e.g. `runs/tasks/<id>`. */
  href: string;
};

export type GroupFull = {
  group: { kind: string; name: string; scope: string | null };
  holders: GroupFullHolder[];
};

const groupFullMetaSchema = z.object({
  group: z.object({
    kind: z.string().catch("named"),
    name: z.string(),
    scope: z.string().nullable().catch(null),
  }),
  holders: z
    .array(
      z.object({
        taskId: z.string(),
        name: z.string().nullable().catch(null),
        state: z.enum(["running", "waiting"]).catch("running"),
        href: z.string(),
      }),
    )
    .catch([]),
});

/** The full group an error names, or null for any other error. */
// eslint-disable-next-line local/no-unknown-parameter-type
export function readGroupFull(error: unknown): GroupFull | null {
  if (apiErrorCode(error) !== CONCURRENCY_GROUP_FULL) return null;
  const parsed = groupFullMetaSchema.safeParse(apiErrorMeta(error));
  return parsed.success ? parsed.data : null;
}

/** "a", "a and b", "a, b and c". */
const joinNames = (names: readonly string[]): string =>
  names.length <= 2
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${String(names.at(-1))}`;

/** A holder as the notice names it: its name, else "A Task". */
export const holderLabel = (holder: GroupFullHolder): string =>
  holder.name ?? "A Task";

/**
 * Where the group is: its name, "on <work item>" when it's keyed by a work
 * item. `workItemLabel` names that work item (its key), else "this work item".
 */
export const groupPlace = (
  group: GroupFull["group"],
  workItemLabel: string | null,
): string =>
  group.scope === null
    ? group.name
    : `${group.name} on ${workItemLabel ?? "this work item"}`;

/** The text after the holders: "Try again when it ends." / "...one of them ends." */
export const groupFullAdvice = (holders: readonly GroupFullHolder[]): string =>
  `Try again when ${holders.length === 1 ? "it" : "one of them"} ends.`;

/**
 * Decision 18's copy as plain text: "Grilling is running and Plan is
 * waiting in plan on SCARN-88. Try again when one of them ends."
 */
export function groupFullText(
  full: GroupFull,
  workItemLabel: string | null,
): string {
  const place = groupPlace(full.group, workItemLabel);
  if (full.holders.length === 0) {
    return `${place} is full. Try again when a Task in it ends.`;
  }
  const who = joinNames(
    full.holders.map((holder) => `${holderLabel(holder)} is ${holder.state}`),
  );
  return `${who} in ${place}. ${groupFullAdvice(full.holders)}`;
}
