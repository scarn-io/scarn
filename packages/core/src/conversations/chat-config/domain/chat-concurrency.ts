/**
 * Which concurrency groups a chat joins (decision 7 of
 * `docs/plans/explicit-chats.md`). Each chat config source has one own-limit
 * group: a `concurrency_groups` row of kind `chat` named after the source
 * (`project` for the project's chat defaults). A chat joins the project's
 * own group with its limit, and the named group it names. A config whose
 * concurrency is the built-in default (null) joins no group. A follow-up joins the groups of the Task it follows, so this is
 * only decided when a chat starts.
 */
import type {
  ChatConcurrency,
  ChatConcurrencyLimit,
  ChatConfigLayer,
} from "../contracts/chat-config";

/** The source name of the project's chat defaults. */
export const PROJECT_CHAT_CONFIG_SOURCE = "project";

/** What a starting chat's concurrency declares: its source's own group and a named group. */
export type ChatConcurrencyDeclarer = {
  /** The own group's name: the source that set the concurrency. */
  source: string;
  /** The source's own limit; null joins no own group. */
  limit: ChatConcurrencyLimit | null;
  namedGroup: string | null;
};

const declarerOf = (
  source: string,
  concurrency: ChatConcurrency | null | undefined,
): ChatConcurrencyDeclarer | null =>
  concurrency == null
    ? null
    : {
        source,
        limit: concurrency.limit,
        namedGroup: concurrency.group,
      };

/**
 * The groups a chat started with the project's chat defaults joins: the
 * project layer's `concurrency` declares them; null or unset declares none.
 */
export const chatConcurrencyDeclarer = (
  project: ChatConfigLayer | null,
): ChatConcurrencyDeclarer | null =>
  declarerOf(PROJECT_CHAT_CONFIG_SOURCE, project?.concurrency);
