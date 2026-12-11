/**
 * Polls `condition` until it holds, failing after `timeoutMs`. For waiting on
 * state a test cannot await directly, such as a fake provider's counters.
 */
export const waitFor = async (
  condition: () => boolean | Promise<boolean>,
  {
    timeoutMs = 5_000,
    intervalMs = 5,
  }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error("timed out waiting for condition");
    }
    await Bun.sleep(intervalMs);
  }
};
