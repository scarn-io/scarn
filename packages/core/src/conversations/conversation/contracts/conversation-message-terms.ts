/**
 * `agent`: an agent's final message when it ended its turn. `person`: what a
 * person wrote. `system`: an action a person took without writing ("Alex
 * ended the conversation").
 */
export const conversationMessageAuthorKindValues = [
  "agent",
  "person",
  "system",
] as const;

export type ConversationMessageAuthorKind =
  (typeof conversationMessageAuthorKindValues)[number];

/**
 * `reply`: an ordinary message. `steer`: a person's message that retried a
 * pipeline step, sent from the step's output (optionally quoting it).
 */
export const conversationMessageKindValues = ["reply", "steer"] as const;

export type ConversationMessageKind =
  (typeof conversationMessageKindValues)[number];

export const CONVERSATION_MESSAGE_QUOTE_TEXT_MAX_LENGTH = 4_000;

/**
 * Who wrote a person message from outside Scarn (a Slack user): the
 * provider, the provider's id for them and the name it showed.
 */
export type ConversationMessageExternalAuthor = {
  provider: string;
  id: string;
  displayName: string;
};

export const CONVERSATION_MESSAGE_BODY_MAX_LENGTH = 20_000;
