import {
  TASK_ERROR_NAMES,
  type NamedError,
} from "@scarn/core/tasks/task/domain/run-error";
import type { SlackEphemeralReason } from "../contracts/slack-message-payload-stored";

/**
 * What Scarn's Slack replies say (decision 20 of
 * `docs/plans/slack-integration.md`), rendered as Block Kit with a plain
 * `text` fallback. Everything that comes from outside this module (agent
 * text, names, branches) is escaped for Slack's `&`, `<` and `>`, which
 * also neutralizes `<!channel>`, `<!here>` and `<@U…>` mentions. Links go
 * to Scarn and are omitted when its public URL is unknown.
 */

/** A section block's `text` limit. */
export const SLACK_SECTION_TEXT_MAX_LENGTH = 3000;

/** The most the plain `text` fallback is allowed to hold. */
export const SLACK_FALLBACK_TEXT_MAX_LENGTH = 4000;

export const SLACK_ANSWER_CUT_SUFFIX = "…full answer in Scarn";

export type SlackMessageView =
  | { kind: "ack"; taskUrl: string | null; waitingFor: SlackAckWaiting }
  | {
      kind: "answer";
      body: string;
      branch: string | null;
      runUrl: string | null;
    }
  | {
      kind: "failed";
      error: Pick<NamedError, "name">;
      runUrl: string | null;
      taskUrl: string | null;
    }
  | { kind: "cancelled"; by: string | null; taskUrl: string | null }
  | {
      kind: "ephemeral";
      reason: SlackEphemeralReason;
      subject: string | null;
    };

/** Null when the Task isn't waiting for a concurrency slot. */
export type SlackAckWaiting = { group: string | null } | null;

type MrkdwnText = { type: "mrkdwn"; text: string };

export type SlackBlock =
  | { type: "section"; text: MrkdwnText }
  | { type: "context"; elements: MrkdwnText[] };

export type SlackRenderedMessage = {
  text: string;
  blocks: SlackBlock[];
};

/** Escapes text for Slack's mrkdwn, so nothing in it becomes a link or mention. */
export const escapeSlackText = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const link = (url: string, label: string): string =>
  `<${url.replaceAll("|", "%7C").replaceAll(">", "%3E")}|${label}>`;

const mrkdwn = (text: string): MrkdwnText => ({ type: "mrkdwn", text });

const section = (text: string): SlackBlock => ({
  type: "section",
  text: mrkdwn(text),
});

const context = (parts: readonly (string | null)[]): SlackBlock[] => {
  const present = parts.filter((part): part is string => part !== null);
  return present.length === 0
    ? []
    : [{ type: "context", elements: [mrkdwn(present.join("  ·  "))] }];
};

/** Bold in mrkdwn; an empty or starred name would break the formatting, so it isn't bolded. */
const bold = (name: string): string =>
  /^[^*\n]+$/u.test(name)
    ? `*${escapeSlackText(name)}*`
    : escapeSlackText(name);

/** The start of an escaped text that ends at a whole entity. */
const safeCut = (escaped: string, at: number): number => {
  const amp = escaped.lastIndexOf("&", at - 1);
  if (amp === -1) return at;
  const semi = escaped.indexOf(";", amp);
  return semi !== -1 && semi >= at ? amp : at;
};

/**
 * `text` escaped, cut to `max` characters at the last paragraph break that
 * fits (else a line break, else a space), ending with
 * {@link SLACK_ANSWER_CUT_SUFFIX}.
 */
export const cutSlackText = (text: string, max: number): string => {
  const escaped = escapeSlackText(text);
  if (escaped.length <= max) return escaped;
  const suffix = `\n\n${SLACK_ANSWER_CUT_SUFFIX}`;
  const budget = max - suffix.length;
  const breakAt = (separator: string): number => {
    const at = escaped.lastIndexOf(separator, budget - separator.length);
    return at > 0 ? at : -1;
  };
  const at = [breakAt("\n\n"), breakAt("\n"), breakAt(" ")].find(
    (index) => index > 0,
  );
  const cut = safeCut(escaped, at ?? budget);
  return `${escaped.slice(0, cut).trimEnd()}${suffix}`;
};

const RUN_ERROR_WORDS: Readonly<Record<string, string>> = {
  [TASK_ERROR_NAMES.timeout]: "The run timed out.",
  [TASK_ERROR_NAMES.heartbeatTimeout]: "The worker stopped responding.",
  [TASK_ERROR_NAMES.maxTurnsExceeded]: "The agent ran out of turns.",
  [TASK_ERROR_NAMES.logArchiveFailed]: "The run's logs couldn't be saved.",
};

/** A run error's class in plain words; never its message, logs or stack. */
export const slackRunErrorWords = (error: Pick<NamedError, "name">): string =>
  RUN_ERROR_WORDS[error.name] ?? "The run failed.";

const ephemeralText = (
  reason: SlackEphemeralReason,
  subject: string | null,
): string => {
  switch (reason) {
    case "channel_not_mapped":
      return "@scarn isn't set up for this channel. A project admin can add it in Scarn → Settings → Integrations.";
    case "empty_request":
      return "Tell me what to do after @scarn";
    case "environment_invalid":
      return subject === null
        ? "@scarn's environment is missing; a project admin can change it in Scarn"
        : `@scarn's environment ${bold(subject)} is missing; a project admin can change it in Scarn`;
    case "chat_config_invalid":
      return "@scarn's settings for this channel don't work right now; a project admin can fix them in Scarn → Settings → Integrations.";
    case "concurrency_group_full":
      return subject === null
        ? "@scarn is busy, try again shortly"
        : `@scarn is busy: ${bold(subject)} is full, try again shortly`;
  }
};

/** Mrkdwn markers dropped for the plain fallback; the escapes stay (Slack reads them in `text` too). */
const plain = (text: string): string =>
  text
    .replaceAll(/<([^|>]+)\|([^>]+)>/gu, "$2")
    .replaceAll(/(^|\s)\*([^*\n]+)\*/gu, "$1$2");

const rendered = (blocks: SlackBlock[]): SlackRenderedMessage => {
  const text = blocks
    .map((block) =>
      block.type === "section"
        ? block.text.text
        : block.elements.map((element) => element.text).join(" "),
    )
    .map(plain)
    .join("\n\n");
  return {
    text:
      text.length <= SLACK_FALLBACK_TEXT_MAX_LENGTH
        ? text
        : text.slice(0, safeCut(text, SLACK_FALLBACK_TEXT_MAX_LENGTH - 1)) +
          "…",
    blocks,
  };
};

/** The blocks and fallback text for one reply. */
export const renderSlackMessage = (
  view: SlackMessageView,
): SlackRenderedMessage => {
  switch (view.kind) {
    case "ack": {
      const headline =
        view.waitingFor === null
          ? "On it"
          : view.waitingFor.group === null
            ? "Waiting for a free slot"
            : `Waiting for ${bold(view.waitingFor.group)}`;
      return rendered([
        section(headline),
        ...context([view.taskUrl && link(view.taskUrl, "View task")]),
      ]);
    }
    case "answer": {
      const body =
        view.body.trim().length === 0
          ? "_(no text)_"
          : cutSlackText(view.body, SLACK_SECTION_TEXT_MAX_LENGTH);
      return rendered([
        section(body),
        ...context([
          view.branch === null
            ? null
            : `Branch \`${escapeSlackText(view.branch.replaceAll("`", ""))}\``,
          view.runUrl && link(view.runUrl, "View run"),
        ]),
      ]);
    }
    case "failed":
      return rendered([
        section(`❌ ${slackRunErrorWords(view.error)}`),
        ...context([
          view.runUrl && link(view.runUrl, "View run"),
          view.taskUrl && link(view.taskUrl, "Retry"),
        ]),
      ]);
    case "cancelled":
      return rendered([
        section(
          view.by === null
            ? "Cancelled in Scarn"
            : `Cancelled by ${bold(view.by)}`,
        ),
        ...context([view.taskUrl && link(view.taskUrl, "View task")]),
      ]);
    case "ephemeral":
      return rendered([section(ephemeralText(view.reason, view.subject))]);
  }
};
