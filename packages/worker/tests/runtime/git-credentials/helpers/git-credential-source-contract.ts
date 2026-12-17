/**
 * The shared contract every {@link GitCredentialSource} meets, so the relay
 * can take any of them: a covered repo gets a credential git can use, an
 * uncovered one gets `null`, and a failing backend rejects without
 * credential material. Run it from each source's own test file with that
 * source's fixtures.
 */
import { describe, expect, test } from "bun:test";
import type {
  GitCredentialSource,
  GitCredentialSourceMode,
} from "../../../../src/runtime/git-credentials/application/git-credential-source";
import {
  parseGitCredential,
  serializeGitCredential,
  type GitCredentialQuery,
} from "../../../../src/runtime/git-credentials/domain/git-credential-protocol";

export type GitCredentialSourceContractFixtures = {
  mode: GitCredentialSourceMode;
  /** A source whose backend holds a credential for `coveredQuery` only. */
  createSource: () => GitCredentialSource | Promise<GitCredentialSource>;
  /** A source whose backend fails (times out, answers 5xx). */
  createFailingSource: () => GitCredentialSource | Promise<GitCredentialSource>;
  coveredQuery: GitCredentialQuery;
  uncoveredQuery: GitCredentialQuery;
  expected: { username: string; password: string };
};

export function describeGitCredentialSourceContract(
  name: string,
  fixtures: GitCredentialSourceContractFixtures,
): void {
  describe(`${name} meets the git credential source contract`, () => {
    test("reports its mode", async () => {
      expect((await fixtures.createSource()).mode).toBe(fixtures.mode);
    });

    test("returns the credential for a covered repo", async () => {
      const source = await fixtures.createSource();
      const credential = await source.get(fixtures.coveredQuery);
      expect(credential).not.toBeNull();
      expect(credential?.username).toBe(fixtures.expected.username);
      expect(credential?.password).toBe(fixtures.expected.password);
    });

    test("answers a repeated query with the same credential", async () => {
      const source = await fixtures.createSource();
      const first = await source.get(fixtures.coveredQuery);
      const second = await source.get(fixtures.coveredQuery);
      expect(second).toEqual(first);
    });

    test("returns a credential git's protocol carries unchanged", async () => {
      const source = await fixtures.createSource();
      const credential = await source.get(fixtures.coveredQuery);
      if (credential === null) throw new Error("expected a credential");
      const roundTripped = parseGitCredential(
        serializeGitCredential(credential),
      );
      expect(roundTripped?.username).toBe(credential.username);
      expect(roundTripped?.password).toBe(credential.password);
      expect(roundTripped?.expiresAt?.getTime()).toBe(
        credential.expiresAt === null
          ? undefined
          : Math.floor(credential.expiresAt.getTime() / 1000) * 1000,
      );
    });

    test("returns null for a repo it doesn't cover", async () => {
      const source = await fixtures.createSource();
      expect(await source.get(fixtures.uncoveredQuery)).toBeNull();
    });

    test("rejects without credential material when its backend fails", async () => {
      const source = await fixtures.createFailingSource();
      let caught: unknown = null;
      try {
        await source.get(fixtures.coveredQuery);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).not.toContain(
        fixtures.expected.password,
      );
    });
  });
}
