import type { ResponseItemOf, ResponseOf } from "./api-responses";

/**
 * The inbox response bodies `scarn inbox` reads, taken from the generated
 * `ScarnClient` (see `./api-responses.ts`).
 */

/** `GET /projects/{id}/inbox/summary`. */
export type InboxSummary = ResponseOf<"inbox", "getProjectInboxSummary">;

/** `GET /projects/{id}/inbox/waits`. */
export type InboxWaits = ResponseOf<"inbox", "listProjectInboxWaits">;

export type InboxWait = InboxWaits["waits"][number];

/** An open question a run asked; mirrored as a work item comment when the run has one. */
export type InboxReplyWait = Extract<InboxWait, { kind: "reply" }>;

/** A `decision` wait node waiting for one of its actions. */
export type InboxDecisionWait = Extract<InboxWait, { kind: "decision" }>;

export type InboxWorkItemRef = NonNullable<InboxWait["workItem"]>;

/** A ready work item that has never had a Task. */
export type InboxReadyWorkItem = InboxWaits["workItems"][number];

/** `GET /projects/{id}/work-items?awaitingApproval=true`. */
export type InboxDraftWorkItemPage = ResponseOf<
  "projects",
  "listProjectWorkItems"
>;

/** A work item with agent comment drafts waiting for approval. */
export type InboxDraftWorkItem = InboxDraftWorkItemPage["items"][number];

/** One of `GET /projects/{id}/notifications`. */
export type InboxNotification = ResponseItemOf<
  "userNotifications",
  "listUserNotifications"
>;
