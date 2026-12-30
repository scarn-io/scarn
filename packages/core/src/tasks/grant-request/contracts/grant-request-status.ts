/**
 * A Task's agent asking a person for more grants when it hands over. A
 * person approves all, some or none of them; the approved grants are added
 * to the Task's own grants, never its step's. A Task has at most one
 * `pending` request.
 *
 * - `pending`: waiting for a person.
 * - `decided`: a person approved `approved` (`[]` is a deny).
 * - `unanswered`: a person replied without deciding.
 * - `withdrawn`: the Task was cancelled while the request was pending.
 *
 * See docs/plans/agent-grant-requests.md.
 */
export const grantRequestStatusValues = [
  "pending",
  "decided",
  "unanswered",
  "withdrawn",
] as const;

export type GrantRequestStatus = (typeof grantRequestStatusValues)[number];
