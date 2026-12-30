/**
 * One `retry` entry: a turn whose run fails with an error named in `on` gets
 * up to `maxAttempts` attempts in total, the first included.
 */
export type RetryPolicyEntry = { on: string[]; maxAttempts: number };
