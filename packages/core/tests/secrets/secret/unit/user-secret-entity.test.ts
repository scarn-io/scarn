import { describe, expect } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { CoreError } from "@/lib/errors";
import {
  SecretEntity,
  UserSecretEntity,
} from "@/secrets/secret/domain/secret-entity";
import {
  projectSecretOwner,
  userSecretOwner,
  type SecretOwner,
} from "@/secrets/secret/domain/secret-owner";
import { concurrentTest } from "tests/utils";

const now = new Date("2026-10-20T12:00:00.000Z");
const later = new Date("2026-10-21T12:00:00.000Z");
const userOwner = userSecretOwner(
  parseUuidV7("019a0000-0000-7000-8000-000000000002"),
);
const encryptedValue = {
  ciphertext: Buffer.from("ciphertext"),
  iv: Buffer.alloc(12),
  authTag: Buffer.alloc(16),
  keyVersion: 1,
};

const createUserSecret = (
  name = "DATADOG_API_KEY",
  owner: SecretOwner = userOwner,
) =>
  UserSecretEntity.create({
    owner: owner as typeof userOwner,
    name,
    encryptedValue,
    lastFour: "abcd",
    now,
  });

const expectCoreError = (fn: () => void, code: string) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code} to be thrown`);
};

describe("UserSecretEntity", () => {
  concurrentTest("is a never-expiring, metadata-free value", () => {
    const secret = createUserSecret("  DATADOG_API_KEY ");

    expect(secret.kind).toBe("user_secret");
    expect(secret.name).toBe("DATADOG_API_KEY");
    expect(secret.status(now)).toBe("active");
    expect(secret.toJSON()).toMatchObject({
      kind: "user_secret",
      valueKind: "static",
      metadataJson: {},
      expiresAt: null,
      owner: userOwner,
    });
  });

  concurrentTest("rejects names that are not UPPER_SNAKE_CASE", () => {
    for (const name of ["", "lowercase", "2FA", "HAS-DASH", "HAS SPACE"]) {
      expectCoreError(() => createUserSecret(name), "SECRET_NAME_INVALID");
    }
  });

  concurrentTest("applies the name rule on rename", () => {
    const secret = createUserSecret();

    expect(secret.rename("NEW_NAME", later).name).toBe("NEW_NAME");
    expectCoreError(() => secret.rename("new", later), "SECRET_NAME_INVALID");
  });

  concurrentTest("may not be owned by a project", () => {
    expectCoreError(
      () =>
        createUserSecret(
          "API_KEY",
          projectSecretOwner(
            parseUuidV7("019a0000-0000-7000-8000-000000000004"),
          ),
        ),
      "SECRET_OWNER_KIND_MISMATCH",
    );
  });

  concurrentTest("round-trips through SecretEntity.rehydrate", () => {
    const secret = createUserSecret();

    const rehydrated = SecretEntity.rehydrate(secret.toJSON());

    expect(rehydrated).toBeInstanceOf(UserSecretEntity);
    expect(rehydrated.toJSON()).toEqual(secret.toJSON());
  });
});
