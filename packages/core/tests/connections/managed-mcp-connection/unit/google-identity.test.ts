import { describe, expect } from "bun:test";
import { parseGoogleIdentity } from "@/connections/managed-mcp-connection/infra/google-identity";
import { concurrentTest } from "tests/utils";

const NO_IDENTITY = {
  userId: null,
  userName: null,
  workspaceId: null,
  workspaceName: null,
};

const base64url = (value: string) =>
  Buffer.from(value, "utf8").toString("base64url");

const jwt = (claims: object) =>
  [
    base64url(JSON.stringify({ alg: "RS256", kid: "key-1", typ: "JWT" })),
    base64url(JSON.stringify(claims)),
    base64url("signature"),
  ].join(".");

const googleClaims = {
  iss: "https://accounts.google.com",
  azp: "client-1.apps.googleusercontent.com",
  aud: "client-1.apps.googleusercontent.com",
  sub: "100000000000000000001",
  email: "user@example.com",
  email_verified: true,
  at_hash: "hash",
  iat: 1_700_000_000,
  exp: 1_700_003_600,
};

describe("parseGoogleIdentity", () => {
  concurrentTest("reads the user from the ID token", () => {
    expect(
      parseGoogleIdentity({
        access_token: "token",
        token_type: "Bearer",
        id_token: jwt(googleClaims),
      }),
    ).toEqual({
      ...NO_IDENTITY,
      userId: "100000000000000000001",
      userName: "user@example.com",
    });
  });

  concurrentTest("leaves claims Google didn't send null", () => {
    expect(
      parseGoogleIdentity({ id_token: jwt({ sub: "user-1", email: " " }) }),
    ).toEqual({ ...NO_IDENTITY, userId: "user-1" });
  });

  concurrentTest("returns all nulls when there is no ID token", () => {
    expect(parseGoogleIdentity({ access_token: "token" })).toEqual(
      NO_IDENTITY,
    );
    expect(parseGoogleIdentity({ id_token: null })).toEqual(NO_IDENTITY);
  });

  concurrentTest("returns null for a malformed ID token", () => {
    expect(parseGoogleIdentity({ id_token: "not-a-jwt" })).toBeNull();
    expect(parseGoogleIdentity({ id_token: "a.%%%.c" })).toBeNull();
    expect(
      parseGoogleIdentity({ id_token: `a.${base64url("not json")}.c` }),
    ).toBeNull();
    expect(
      parseGoogleIdentity({ id_token: `a.${base64url("[1]")}.c` }),
    ).toBeNull();
    expect(parseGoogleIdentity({ id_token: jwt({ sub: 1 }) })).toBeNull();
    expect(parseGoogleIdentity({ id_token: 42 })).toBeNull();
    expect(parseGoogleIdentity("token")).toBeNull();
    expect(parseGoogleIdentity(null)).toBeNull();
  });
});
