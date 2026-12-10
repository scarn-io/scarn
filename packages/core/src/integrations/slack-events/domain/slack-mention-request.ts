/**
 * A mention's request (decision 11 of `docs/plans/slack-integration.md`):
 * its text with the bot's mention removed, other user mentions as
 * `@display-name`, channel links as `#name`, links as their URL, `&amp;`,
 * `&lt;` and `&gt;` unescaped, trimmed. Names come from the inline label
 * when Slack sends one, else from `names`, else the raw id.
 */

const SLACK_TOKEN = /<([^<>]*)>/gu;

export type SlackMentionReferences = {
  /** User ids to name, the bot excluded. */
  userIds: string[];
  /** Channel ids sent without an inline name. */
  channelIds: string[];
};

export type SlackNames = {
  user(id: string): string | null;
  channel(id: string): string | null;
};

const splitLabel = (inner: string): { value: string; label: string | null } => {
  const bar = inner.indexOf("|");
  return bar === -1
    ? { value: inner, label: null }
    : { value: inner.slice(0, bar), label: inner.slice(bar + 1) || null };
};

const tokensOf = (text: string): string[] =>
  [...text.matchAll(SLACK_TOKEN)].map((match) => match[1] ?? "");

/** The ids in `text` whose names have to be looked up. */
export const slackMentionReferences = (
  text: string,
  botUserId: string,
): SlackMentionReferences => {
  const userIds = new Set<string>();
  const channelIds = new Set<string>();
  for (const inner of tokensOf(text)) {
    const { value, label } = splitLabel(inner);
    if (value.startsWith("@")) {
      const id = value.slice(1);
      if (id && id !== botUserId && label === null) userIds.add(id);
    } else if (value.startsWith("#")) {
      const id = value.slice(1);
      if (id && label === null) channelIds.add(id);
    }
  }
  return { userIds: [...userIds], channelIds: [...channelIds] };
};

const SPECIAL_MENTIONS: Record<string, string> = {
  "!here": "@here",
  "!channel": "@channel",
  "!everyone": "@everyone",
};

const renderToken = (
  inner: string,
  botUserId: string,
  names: SlackNames,
): string => {
  const { value, label } = splitLabel(inner);
  if (value.startsWith("@")) {
    const id = value.slice(1);
    if (id === botUserId) return "";
    return `@${label ?? names.user(id) ?? id}`;
  }
  if (value.startsWith("#")) {
    const id = value.slice(1);
    return `#${label ?? names.channel(id) ?? id}`;
  }
  if (value.startsWith("!")) {
    return SPECIAL_MENTIONS[value] ?? label ?? value.slice(1);
  }
  return value;
};

const unescapeSlack = (text: string): string =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export const parseSlackMentionRequest = (
  text: string,
  botUserId: string,
  names: SlackNames,
): string =>
  unescapeSlack(
    text.replace(SLACK_TOKEN, (_match, inner: string) =>
      renderToken(inner, botUserId, names),
    ),
  ).trim();
