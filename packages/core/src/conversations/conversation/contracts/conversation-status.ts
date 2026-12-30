/**
 * `working`: the agent has the floor. `queued`: a person wrote and the
 * agent's next turn waits for those messages; more join it until they are
 * delivered. `idle`: nothing is pending; whether a person is awaited is the
 * latest Task's own status (`waiting_for_person`), not the conversation's.
 * A conversation never ends.
 */
export const conversationStatusValues = ["working", "queued", "idle"] as const;

export type ConversationStatus = (typeof conversationStatusValues)[number];
