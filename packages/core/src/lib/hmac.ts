import { createHmac, timingSafeEqual } from "node:crypto";

/** Hex HMAC-SHA256 of `message`, keyed by `secret` as UTF-8. */
export const hmacSha256Hex = (secret: string, message: string): string =>
  createHmac("sha256", secret).update(message).digest("hex");

/**
 * Compares two hex digests in constant time. An empty or different-length
 * `provided` is a mismatch; the early return leaks only the length.
 */
export const hexDigestsMatch = (
  provided: string,
  expected: string,
): boolean => {
  const providedBuffer = Buffer.from(provided, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return (
    providedBuffer.length > 0 &&
    providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer)
  );
};
