import { verifyHs256Jwt } from "./hs256";

/** Bounds what a socket attachment stores; a real machine id is far shorter. */
export const MAX_MACHINE_ID_LENGTH = 128;

/**
 * Verifies the short-lived HS256 JWT a worker presents when connecting.
 * Claims: `pid` (project id), `sub` (worker id), `oid` (org id, non-empty),
 * `exp` (seconds since epoch) and optionally `mid` (machine id, non-empty and
 * at most {@link MAX_MACHINE_ID_LENGTH} characters). Tokens from older CLIs
 * carry no `mid` and stay valid.
 */
export interface WorkSignalClaims {
  pid: string;
  sub: string;
  oid: string;
  exp: number;
  mid?: string;
}

export async function verifyWorkSignalToken(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): Promise<WorkSignalClaims | null> {
  const payload = await verifyHs256Jwt(token, secret);
  if (!payload) return null;
  const { pid, sub, exp, oid, mid } = payload;
  if (
    typeof pid !== "string" ||
    typeof sub !== "string" ||
    typeof exp !== "number" ||
    typeof oid !== "string" ||
    oid === ""
  ) {
    return null;
  }
  if (exp * 1000 <= nowMs) return null;
  if (mid === undefined) return { pid, sub, oid, exp };
  if (
    typeof mid !== "string" ||
    mid === "" ||
    mid.length > MAX_MACHINE_ID_LENGTH
  ) {
    return null;
  }
  return { pid, sub, oid, exp, mid };
}
