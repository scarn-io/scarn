import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { normalizeDate } from "@scarn/core/work-items/work-item/domain/date-utils";

export const CONVERSATION_MESSAGE_BODY_MAX_LENGTH = 20_000;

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

export const EXTERNAL_AUTHOR_DISPLAY_NAME_MAX_LENGTH = 80;

const EXTERNAL_PROVIDER_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * Who wrote a person message from outside Scarn (a Slack user): the
 * provider, the provider's id for them and the name it showed.
 */
export type ConversationMessageExternalAuthor = {
  provider: string;
  id: string;
  displayName: string;
};

/**
 * An external author's name as Scarn shows it: whitespace (newlines
 * included) collapsed to single spaces, trimmed and capped, so the
 * provider's text can't break out of a transcript line. Empty when nothing
 * is left.
 */
export const externalAuthorDisplayName = (
  author: ConversationMessageExternalAuthor,
): string =>
  author.displayName
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, EXTERNAL_AUTHOR_DISPLAY_NAME_MAX_LENGTH)
    .trim();

/**
 * The name a message's author is shown under: the user's username, or an
 * external author's cleaned display name. Null when there is none (an
 * agent, an unknown user, an external author with an empty name).
 */
export const messageAuthorName = (
  message: Pick<ConversationMessageEntity, "authorUserId" | "authorExternal">,
  usernames: ReadonlyMap<UuidV7, { username: string | null }>,
): string | null => {
  if (message.authorExternal) {
    return externalAuthorDisplayName(message.authorExternal) || null;
  }
  return message.authorUserId
    ? (usernames.get(message.authorUserId)?.username ?? null)
    : null;
};

/** A person message's author: a Scarn user or someone outside Scarn. */
export type PersonAuthor =
  | { authorUserId: UuidV7; authorExternal?: undefined }
  | { authorUserId?: undefined; authorExternal: ConversationMessageExternalAuthor };

export type ConversationMessageEntityProps = {
  id: UuidV7;
  conversationId: UuidV7;
  authorKind: ConversationMessageAuthorKind;
  /**
   * Null for an agent message and for a person message from outside Scarn;
   * the acting person otherwise.
   */
  authorUserId: UuidV7 | null;
  /** Who wrote a person message from outside Scarn; null otherwise. */
  authorExternal?: ConversationMessageExternalAuthor | null | undefined;
  /** The attempt that wrote an agent message. */
  taskRunId: UuidV7 | null;
  /** The attempt a person or system message was delivered into. */
  deliveredToTaskRunId: UuidV7 | null;
  /**
   * The grant request an agent message carries, or whose decision a system
   * message records; omitted means none.
   */
  grantRequestId?: UuidV7 | null | undefined;
  /** Omitted means `reply`. */
  kind?: ConversationMessageKind | undefined;
  /** The text a steer message quotes; null otherwise. */
  quoteText?: string | null | undefined;
  body: string;
  createdAt?: Date | string | null | undefined;
};

type NewMessageProps = {
  id?: UuidV7 | undefined;
  conversationId: UuidV7;
  body: string;
  grantRequestId?: UuidV7 | null | undefined;
  createdAt?: Date | undefined;
};

const authorIsValid = (
  authorKind: ConversationMessageAuthorKind,
  authorUserId: UuidV7 | null,
  authorExternal: ConversationMessageExternalAuthor | null,
): boolean => {
  switch (authorKind) {
    case "agent":
      return authorUserId === null && authorExternal === null;
    case "person":
      return (authorUserId === null) !== (authorExternal === null);
    case "system":
      return authorUserId !== null && authorExternal === null;
  }
};

const personAuthorProps = (
  author: PersonAuthor,
): {
  authorUserId: UuidV7 | null;
  authorExternal: ConversationMessageExternalAuthor | null;
} => {
  if (author.authorExternal === undefined) {
    return { authorUserId: author.authorUserId, authorExternal: null };
  }
  const displayName = externalAuthorDisplayName(author.authorExternal);
  const provider = author.authorExternal.provider.trim();
  const id = author.authorExternal.id.trim();
  if (!displayName || !EXTERNAL_PROVIDER_PATTERN.test(provider) || !id) {
    throw new CoreValidationError(
      "An external author needs a provider (a lowercase slug), an id and a display name",
      "CONVERSATION_MESSAGE_AUTHOR_INVALID",
    );
  }
  return { authorUserId: null, authorExternal: { provider, id, displayName } };
};

export class ConversationMessageEntity {
  public readonly id: UuidV7;
  public readonly conversationId: UuidV7;
  public readonly authorKind: ConversationMessageAuthorKind;
  public readonly authorUserId: UuidV7 | null;
  public readonly authorExternal: ConversationMessageExternalAuthor | null;
  public readonly taskRunId: UuidV7 | null;
  public readonly deliveredToTaskRunId: UuidV7 | null;
  public readonly grantRequestId: UuidV7 | null;
  public readonly kind: ConversationMessageKind;
  public readonly quoteText: string | null;
  public readonly body: string;
  public readonly createdAt: Date | null | undefined;

  private constructor(props: ConversationMessageEntityProps) {
    const body = props.body.trim();
    if (!body) {
      throw new CoreValidationError(
        "Conversation message body is required",
        "CONVERSATION_MESSAGE_BODY_REQUIRED",
      );
    }
    if (body.length > CONVERSATION_MESSAGE_BODY_MAX_LENGTH) {
      throw new CoreValidationError(
        `Conversation message body must be at most ${String(CONVERSATION_MESSAGE_BODY_MAX_LENGTH)} characters`,
        "CONVERSATION_MESSAGE_BODY_TOO_LONG",
      );
    }
    const authorExternal = props.authorExternal ?? null;
    if (!authorIsValid(props.authorKind, props.authorUserId, authorExternal)) {
      throw new CoreValidationError(
        "An agent message has no author, a person message has a user or an external author, and a system message has a user",
        "CONVERSATION_MESSAGE_AUTHOR_INVALID",
      );
    }
    const kind = props.kind ?? "reply";
    const quoteText = props.quoteText?.trim() || null;
    if (kind === "steer" && props.authorKind !== "person") {
      throw new CoreValidationError(
        "Only a person writes a steer message",
        "CONVERSATION_MESSAGE_KIND_INVALID",
      );
    }
    if (quoteText !== null && kind !== "steer") {
      throw new CoreValidationError(
        "Only a steer message quotes text",
        "CONVERSATION_MESSAGE_QUOTE_INVALID",
      );
    }
    if (
      quoteText !== null &&
      quoteText.length > CONVERSATION_MESSAGE_QUOTE_TEXT_MAX_LENGTH
    ) {
      throw new CoreValidationError(
        `Conversation message quote must be at most ${String(CONVERSATION_MESSAGE_QUOTE_TEXT_MAX_LENGTH)} characters`,
        "CONVERSATION_MESSAGE_QUOTE_TOO_LONG",
      );
    }

    this.id = parseUuidV7(props.id);
    this.conversationId = parseUuidV7(props.conversationId);
    this.authorKind = props.authorKind;
    this.authorUserId =
      props.authorUserId === null ? null : parseUuidV7(props.authorUserId);
    this.authorExternal = authorExternal;
    this.taskRunId =
      props.taskRunId === null ? null : parseUuidV7(props.taskRunId);
    this.deliveredToTaskRunId =
      props.deliveredToTaskRunId === null
        ? null
        : parseUuidV7(props.deliveredToTaskRunId);
    this.grantRequestId =
      props.grantRequestId == null ? null : parseUuidV7(props.grantRequestId);
    this.kind = kind;
    this.quoteText = quoteText;
    this.body = body;
    this.createdAt = normalizeDate(props.createdAt);
  }

  static agent(
    props: NewMessageProps & { taskRunId: UuidV7 },
  ): ConversationMessageEntity {
    return new ConversationMessageEntity({
      id: props.id ?? createUuidV7(),
      conversationId: props.conversationId,
      authorKind: "agent",
      authorUserId: null,
      taskRunId: props.taskRunId,
      deliveredToTaskRunId: null,
      grantRequestId: props.grantRequestId,
      body: props.body,
      createdAt: props.createdAt,
    });
  }

  static person(props: NewMessageProps & PersonAuthor): ConversationMessageEntity {
    return ConversationMessageEntity.inbound("person", props);
  }

  /** A person's message that retried a step, undelivered until the retry's first run. */
  static steer(
    props: NewMessageProps &
      PersonAuthor & {
        quoteText?: string | null | undefined;
      },
  ): ConversationMessageEntity {
    return new ConversationMessageEntity({
      id: props.id ?? createUuidV7(),
      conversationId: props.conversationId,
      authorKind: "person",
      ...personAuthorProps(props),
      taskRunId: null,
      deliveredToTaskRunId: null,
      kind: "steer",
      quoteText: props.quoteText ?? null,
      body: props.body,
      createdAt: props.createdAt,
    });
  }

  static system(
    props: NewMessageProps & { authorUserId: UuidV7 },
  ): ConversationMessageEntity {
    return ConversationMessageEntity.inbound("system", props);
  }

  private static inbound(
    authorKind: "person" | "system",
    props: NewMessageProps & PersonAuthor,
  ) {
    return new ConversationMessageEntity({
      id: props.id ?? createUuidV7(),
      conversationId: props.conversationId,
      authorKind,
      ...personAuthorProps(props),
      taskRunId: null,
      deliveredToTaskRunId: null,
      grantRequestId: props.grantRequestId,
      body: props.body,
      createdAt: props.createdAt,
    });
  }

  static rehydrate(
    props: ConversationMessageEntityProps,
  ): ConversationMessageEntity {
    return new ConversationMessageEntity(props);
  }

  toJSON(): ConversationMessageEntityProps {
    return {
      id: this.id,
      conversationId: this.conversationId,
      authorKind: this.authorKind,
      authorUserId: this.authorUserId,
      authorExternal: this.authorExternal,
      taskRunId: this.taskRunId,
      deliveredToTaskRunId: this.deliveredToTaskRunId,
      grantRequestId: this.grantRequestId,
      kind: this.kind,
      quoteText: this.quoteText,
      body: this.body,
      createdAt: this.createdAt,
    };
  }
}
