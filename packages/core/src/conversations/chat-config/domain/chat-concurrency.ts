/**
 * Which concurrency groups a chat joins (decision 7 of
 * `docs/plans/explicit-chats.md`). Each chat config source has one own-limit
 * group: a `concurrency_groups` row of kind `chat` named after the source
 * (`project` for the project's chat defaults; later one per Slack
 * integration). A chat joins the own group of the layer its resolved
 * `concurrency` came from, with that layer's limit, and the named group it
 * names. A config whose concurrency is the built-in default (null) joins no
 * group. A follow-up joins the groups of the Task it follows, so this is
 * only decided when a chat starts.
 */
import type {
  ChatConcurrency,
  ChatConcurrencyLimit,
  ChatConfigLayer,
} from "./chat-config";

/** The source name of the project's chat defaults. */
export const PROJECT_CHAT_CONFIG_SOURCE = "project";

/** The source name of a project integration's surface layer (a Slack integration). */
export const integrationChatConfigSource = (integrationId: string): string =>
  `integration:${integrationId}`;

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
 * The groups a chat started with these layers joins: the first layer that
 * sets `concurrency` (the surface's, then the project's) declares them.
 * A layer that sets it to null, or none setting it, declares none.
 */
export const chatConcurrencyDeclarer = (layers: {
  surface: { source: string; layer: ChatConfigLayer } | null;
  project: ChatConfigLayer | null;
}): ChatConcurrencyDeclarer | null => {
  if (layers.surface && layers.surface.layer.concurrency !== undefined) {
    return declarerOf(layers.surface.source, layers.surface.layer.concurrency);
  }
  return declarerOf(PROJECT_CHAT_CONFIG_SOURCE, layers.project?.concurrency);
};
