/**
 * Says so when a push took `key` over from a setup (setups-and-library
 * decision 17): git owns it from now on. When that was the last key the setup
 * owned, it says the setup graduated too; only one takeover per setup can be
 * the last, so that line appears once. A server without takeovers sends no
 * `takenOverFrom`.
 */
export function logTakeover(
  key: string,
  takenOverFrom: { setupKey: string; graduated?: boolean } | null | undefined,
  log: (msg: string) => void,
): void {
  if (!takenOverFrom) return;
  log(`${key}: now source-controlled (was setup "${takenOverFrom.setupKey}")`);
  if (takenOverFrom.graduated === true) {
    log(
      `setup "${takenOverFrom.setupKey}" graduated: everything it owned is now in git`,
    );
  }
}
