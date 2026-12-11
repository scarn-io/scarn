import { ENGINE_ERRORS } from "@scarn/core/pipeline-executions/pipeline-run/domain/engine/types";
import type { NamedError } from "@scarn/core/tasks/task/domain/run-error";
import type { SlackEphemeralReason } from "../contracts/slack-message-payload-stored";

/**
 * What Scarn's Slack replies say (decision 20 of
 * `docs/plans/slack-integration.md`, decision 14 of
 * `docs/plans/slack-mention-pipelines.md`), rendered as Block Kit with a plain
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
  | { kind: "run_ack"; held: boolean; runUrl: string | null }
  | { kind: "run_reply"; reply: string; runUrl: string | null }
  | { kind: "run_failed"; failure: SlackRunFailure; runUrl: string | null }
  | { kind: "run_cancelled"; by: string | null; runUrl: string | null }
  | {
      kind: "ephemeral";
      reason: SlackEphemeralReason;
      subject: string | null;
    };

/** Why a run's thread hears it failed: its error, or a success with no `reply`. */
export type SlackRunFailure = Pick<NamedError, "name"> | "no_reply";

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

export const SLACK_NO_REPLY_WORDS = "The pipeline returned no reply.";

const RUN_ERROR_WORDS: Readonly<Record<string, string>> = {
  [ENGINE_ERRORS.stepFailed]: "A step failed.",
  [ENGINE_ERRORS.healthCheckFailed]: "A health check failed.",
  [ENGINE_ERRORS.timeout]: "A step timed out.",
  [ENGINE_ERRORS.heartbeatTimeout]: "The worker stopped responding.",
  [ENGINE_ERRORS.maxRunsExceeded]: "A step ran too many times.",
  [ENGINE_ERRORS.maxTurnsExceeded]: "The agent ran out of turns.",
  [ENGINE_ERRORS.conditionError]: "A route condition couldn't be evaluated.",
  [ENGINE_ERRORS.argsError]: "A step's arguments were invalid.",
  [ENGINE_ERRORS.lanesFailed]: "A parallel branch failed.",
  [ENGINE_ERRORS.outputInvalid]: "The pipeline's output was invalid.",
  [ENGINE_ERRORS.failed]: "The run failed.",
};

/**
 * A run error's class in plain words, or the class itself (a fail node's
 * own error) in code; never its message, logs or stack.
 */
export const slackRunErrorWords = (failure: SlackRunFailure): string => {
  if (failure === "no_reply") return SLACK_NO_REPLY_WORDS;
  const words = RUN_ERROR_WORDS[failure.name];
  if (words !== undefined) return words;
  const name = escapeSlackText(failure.name.replaceAll("`", "")).trim();
  return name.length === 0 ? "The run failed." : `The run failed: \`${name}\``;
};

const ephemeralText = (
  reason: SlackEphemeralReason,
  subject: string | null,
): string => {
  switch (reason) {
    case "channel_not_mapped":
      return "@scarn isn't set up for this channel. A project admin can add it in Scarn → Settings → Integrations.";
    case "empty_request":
      return "Tell me what to do after @scarn";
    case "no_rule":
      return "@scarn isn't set up to answer here yet. A project admin can add a `slack.mention` automation";
    case "start_failed":
      return subject === null
        ? "@scarn couldn't start; a project admin can check the automation in Scarn"
        : `@scarn couldn't start ${bold(subject)}; a project admin can check the automation in Scarn`;
    case "thread_busy":
      return "This thread already has 10 requests waiting; try again when they finish";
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
    case "run_ack":
      return rendered([
        section(view.held ? "Queued behind the previous request" : "On it"),
        ...context([view.runUrl && link(view.runUrl, "View run")]),
      ]);
    case "run_reply": {
      const reply =
        view.reply.trim().length === 0
          ? "_(no text)_"
          : cutSlackText(view.reply, SLACK_SECTION_TEXT_MAX_LENGTH);
      return rendered([
        section(reply),
        ...context([view.runUrl && link(view.runUrl, "View run")]),
      ]);
    }
    case "run_failed":
      return rendered([
        section(`❌ ${slackRunErrorWords(view.failure)}`),
        ...context([view.runUrl && link(view.runUrl, "View run")]),
      ]);
    case "run_cancelled":
      return rendered([
        section(
          view.by === null
            ? "Cancelled in Scarn"
            : `Cancelled by ${bold(view.by)}`,
        ),
        ...context([view.runUrl && link(view.runUrl, "View run")]),
      ]);
    case "ephemeral":
      return rendered([section(ephemeralText(view.reason, view.subject))]);
  }
};
