/**
 * The worker's default idle backoff ceiling for claim polls when push isn't
 * connected (`SCARN_WORK_MAX_POLL_INTERVAL_MS` overrides it). The server
 * derives its presence window from it (ADR 0028), so the two stay linked.
 */
export const DEFAULT_MAX_POLL_INTERVAL_MS = 600_000;

/**
 * A machine that polled a project's claim route within this window but holds
 * no push socket has presence `unknown`, not `offline`: 1.5 × the default
 * poll cap, so one missed poll doesn't flip it.
 */
export const RECENT_CLAIM_POLL_WINDOW_MS = DEFAULT_MAX_POLL_INTERVAL_MS * 1.5;
