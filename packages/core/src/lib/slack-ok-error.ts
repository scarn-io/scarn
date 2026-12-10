import { z } from "zod";

/**
 * Slack answers most failures with HTTP 200 and `{ ok: false, error }`. Shared
 * by the managed MCP token endpoint reader and the Slack Web API client so
 * both read Slack's errors the same way.
 */

const slackOkFalseSchema = z.object({
  ok: z.literal(false),
  error: z.string().optional(),
});

const parseJson = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

/**
 * The `error` of a `{ ok: false }` response body ("" when Slack sent none),
 * or null when the body is not a Slack failure.
 */
export const slackOkFalseError = (body: string): string | null => {
  const parsed = slackOkFalseSchema.safeParse(parseJson(body));
  return parsed.success ? (parsed.data.error ?? "") : null;
};
