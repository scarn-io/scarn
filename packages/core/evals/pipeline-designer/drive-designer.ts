/**
 * Drives a real designer through the API as the builder page does: seeds the
 * project with the fixture catalog, opens a designer chat with the case's
 * prompt, waits for the turn on a connected machine, and grades the
 * session's latest draft. Every request goes through `fetch`, so the flow is
 * tested without a server or an AI.
 */
import type { DesignerEvalCase } from "./cases";
import { fixtureCatalog } from "./fixture-catalog";
import { gradeDraft, type DesignerEvalGrade } from "./grade";

export type EvalFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type DesignerDriver = {
  /** The API origin, e.g. `http://localhost:3001`; routes live under `/api`. */
  baseUrl: string;
  projectId: string;
  fetch: EvalFetch;
  /** Waits between polls; tests pass one that returns at once. */
  sleep: (ms: number) => Promise<void>;
  pollMs?: number;
  /** How long one designer turn may take. */
  turnTimeoutMs?: number;
  now?: () => number;
  log?: (line: string) => void;
};

/** The Task statuses a chat turn ends in: the designer replied or gave up. */
const TURN_OVER = new Set([
  "waiting_for_person",
  "succeeded",
  "failed",
  "cancelled",
]);

/** Sent once when the first turn ends without a draft, e.g. on a question. */
export const NUDGE =
  "Go with your best judgement on anything still open and save a draft.";

type Conversation = { id: string; latestTaskStatus: string | null };

const request = async (
  driver: DesignerDriver,
  method: "GET" | "POST",
  path: string,
  body?: object,
): Promise<unknown> => {
  const response = await driver.fetch(`${driver.baseUrl}/api${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    throw new Error(
      `${method} ${path}: ${String(response.status)} ${await response.text()}`,
    );
  }
  return (await response.json()) as unknown;
};

const builderPath = (driver: DesignerDriver, rest: string) =>
  `/projects/${driver.projectId}/builder${rest}`;

/**
 * Makes the fixture catalog's starters active in the project: opens each
 * starter's builder session and saves it. Content already active saves as
 * it is.
 */
export const seedCatalog = async (
  driver: DesignerDriver,
  catalogKey: string,
): Promise<void> => {
  for (const starterKey of fixtureCatalog(catalogKey).starterKeys) {
    const session = (await request(
      driver,
      "POST",
      builderPath(driver, "/conversations"),
      { starterKey },
    )) as Conversation;
    await request(
      driver,
      "POST",
      builderPath(driver, `/sessions/${session.id}/save`),
    );
    driver.log?.(`seeded ${starterKey}`);
  }
};

const waitForTurn = async (
  driver: DesignerDriver,
  conversationId: string,
): Promise<string> => {
  const now = driver.now ?? Date.now;
  const deadline = now() + (driver.turnTimeoutMs ?? 15 * 60_000);
  for (;;) {
    const conversation = (await request(
      driver,
      "GET",
      `/conversations/${conversationId}`,
    )) as Conversation;
    const status = conversation.latestTaskStatus;
    if (status !== null && TURN_OVER.has(status)) return status;
    if (now() > deadline) {
      throw new Error(
        `designer turn still ${String(status)} after ${String(driver.turnTimeoutMs ?? 15 * 60_000)}ms: is a machine connected?`,
      );
    }
    await driver.sleep(driver.pollMs ?? 5_000);
  }
};

const latestBundle = async (
  driver: DesignerDriver,
  sessionId: string,
): Promise<unknown> => {
  const { draft } = (await request(
    driver,
    "GET",
    builderPath(driver, `/sessions/${sessionId}/drafts/latest`),
  )) as { draft: { bundle: unknown } | null };
  return draft?.bundle ?? null;
};

export type DesignerEvalRun = DesignerEvalGrade & { sessionId: string };

/**
 * Runs one case: a designer chat with its prompt, a nudge if the first turn
 * saved no draft, then the grade of the latest draft. No draft at all fails
 * every check with "bundle shape".
 */
export const runCase = async (
  driver: DesignerDriver,
  evalCase: DesignerEvalCase,
): Promise<DesignerEvalRun> => {
  const conversation = (await request(
    driver,
    "POST",
    builderPath(driver, "/conversations"),
    { body: evalCase.prompt },
  )) as Conversation;
  driver.log?.(`${evalCase.id}: session ${conversation.id}`);
  let status = await waitForTurn(driver, conversation.id);
  let bundle = await latestBundle(driver, conversation.id);
  if (bundle === null && status === "waiting_for_person") {
    await request(
      driver,
      "POST",
      `/conversations/${conversation.id}/messages`,
      {
        body: NUDGE,
      },
    );
    await driver.sleep(driver.pollMs ?? 5_000);
    status = await waitForTurn(driver, conversation.id);
    bundle = await latestBundle(driver, conversation.id);
  }
  return { ...gradeDraft(evalCase, bundle), sessionId: conversation.id };
};

/** One line per check, for the runner's report. */
export const formatRun = (run: DesignerEvalRun): string =>
  [
    `${run.passed ? "PASS" : "FAIL"} ${run.caseId} (session ${run.sessionId})`,
    ...run.checks.map(
      (check) =>
        `  ${check.ok ? "ok  " : "FAIL"} ${check.name}${check.detail ? `\n      ${check.detail.split("\n").join("\n      ")}` : ""}`,
    ),
  ].join("\n");
