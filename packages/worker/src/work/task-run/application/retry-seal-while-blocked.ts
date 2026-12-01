/**
 * Retries a seal (completing, failing or yielding a run) while the server
 * refuses it with a 409 that asks the worker to wait rather than give up:
 *
 * - `MANAGED_OPERATION_IN_FLIGHT`: a managed connection call of the run is
 *   still leased. The relay releases it just after its response finishes
 *   streaming, so a seal sent right after the step's last call can race it.
 * - `MANAGED_CONNECTION_REFRESH_PENDING`: a token refresh on a pinned
 *   connection hasn't committed yet.
 *
 * Any other error, including every other 409, is thrown at once. The wait is
 * bounded by {@link SEAL_BLOCKED_MAX_WAIT_MS}, which outlasts the server's
 * per-call lease (4 min plus a 5 s grace); past that lease the server stops
 * blocking and fails the run with `operation_unknown` instead. The caller
 * keeps the run's heartbeat going while this waits.
 */

export const sealBlockedCodes = [
  "MANAGED_OPERATION_IN_FLIGHT",
  "MANAGED_CONNECTION_REFRESH_PENDING",
] as const;

export type SealBlockedCode = (typeof sealBlockedCodes)[number];

export const SEAL_BLOCKED_FIRST_DELAY_MS = 250;
export const SEAL_BLOCKED_MAX_DELAY_MS = 5_000;
export const SEAL_BLOCKED_MAX_WAIT_MS = 5 * 60_000;

/**
 * The blocking code of a worker API failure, or null. The SDK throws
 * `Error(JSON.stringify(problem))`, where the problem details carry the HTTP
 * `status` and the Scarn `code`.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- narrows a caught value, not a real input boundary
export function sealBlockedCode(error: unknown): SealBlockedCode | null {
  const message = error instanceof Error ? error.message : null;
  if (!message?.startsWith("{")) return null;
  try {
    const problem: unknown = JSON.parse(message);
    if (
      typeof problem === "object" &&
      problem !== null &&
      "status" in problem &&
      problem.status === 409 &&
      "code" in problem &&
      typeof problem.code === "string"
    ) {
      return sealBlockedCodes.find((code) => code === problem.code) ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

export type RetrySealWhileBlockedOptions = {
  sleep: (milliseconds: number) => Promise<void>;
  now?: (() => number) | undefined;
  maxWaitMs?: number | undefined;
  onBlocked?:
    | ((details: {
        code: SealBlockedCode;
        attempt: number;
        retryInMs: number;
      }) => void)
    | undefined;
};

export async function retrySealWhileBlocked<T>(
  seal: () => Promise<T>,
  options: RetrySealWhileBlockedOptions,
): Promise<T> {
  const now = options.now ?? Date.now;
  const giveUpAt = now() + (options.maxWaitMs ?? SEAL_BLOCKED_MAX_WAIT_MS);
  let delayMs = SEAL_BLOCKED_FIRST_DELAY_MS;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await seal();
    } catch (error) {
      const code = sealBlockedCode(error);
      const remainingMs = giveUpAt - now();
      if (code === null || remainingMs <= 0) {
        throw error;
      }
      const retryInMs = Math.min(delayMs, remainingMs);
      options.onBlocked?.({ code, attempt, retryInMs });
      await options.sleep(retryInMs);
      delayMs = Math.min(delayMs * 2, SEAL_BLOCKED_MAX_DELAY_MS);
    }
  }
}
