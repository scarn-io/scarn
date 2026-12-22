import { describe, expect } from "bun:test";
import { CoreValidationError } from "@/lib/errors";
import {
  isStoreKey,
  isStoreNamespace,
  isValidStoreTtlSeconds,
  parseStoreKey,
  parseStoreNamespace,
  STORE_TTL_MAX_SECONDS,
  STORE_TTL_MIN_SECONDS,
  STORE_VALUE_MAX_BYTES,
  StoreWritesRefusedError,
  storeValueLooksLikeSecret,
  storeValueRefusal,
  storeValueSizeBytes,
} from "@/store/store-entry/domain/store-entry";
import { storeGrantsCover } from "@/store/store-entry/domain/store-actor";
import { concurrentTest } from "tests/utils";

describe("store namespaces", () => {
  concurrentTest(
    "accept 1–100 characters of a-z, 0-9, '.', '_', ':' and '-'",
    () => {
      for (const namespace of [
        "a",
        "closed-digest",
        "team.a:v2_x",
        "x".repeat(100),
      ]) {
        expect(isStoreNamespace(namespace)).toBe(true);
      }
    },
  );

  concurrentTest("refuse anything else", () => {
    for (const namespace of [
      "",
      "x".repeat(101),
      "Upper",
      "has space",
      "slash/x",
      "émoji",
    ]) {
      expect(isStoreNamespace(namespace)).toBe(false);
    }
    expect(() => parseStoreNamespace("Bad")).toThrow(CoreValidationError);
    expect(() => parseStoreNamespace("Bad")).toThrow(
      expect.objectContaining({ code: "STORE_NAMESPACE_INVALID" }),
    );
  });
});

describe("store keys", () => {
  concurrentTest("accept 1–200 characters of printable text", () => {
    for (const key of [
      "a",
      "done:123",
      "With Spaces/and ünïcode 🎉",
      "k".repeat(200),
    ]) {
      expect(isStoreKey(key)).toBe(true);
    }
    expect(isStoreKey("🎉".repeat(200))).toBe(true);
  });

  concurrentTest("refuse empty, too long, or control characters", () => {
    for (const key of [
      "",
      "k".repeat(201),
      "tab\there",
      "new\nline",
      "nul\u0000",
    ]) {
      expect(isStoreKey(key)).toBe(false);
    }
    expect(() => parseStoreKey("")).toThrow(
      expect.objectContaining({ code: "STORE_KEY_INVALID" }),
    );
  });
});

describe("store values", () => {
  concurrentTest("are sized as their UTF-8 JSON", () => {
    expect(storeValueSizeBytes("abc")).toBe(5);
    expect(storeValueSizeBytes({ a: 1 })).toBe(7);
    expect(storeValueSizeBytes("é")).toBe(4);
  });

  concurrentTest("may be at most 64 KiB serialized", () => {
    const fits = "x".repeat(STORE_VALUE_MAX_BYTES - 2);
    expect(storeValueRefusal(fits)).toBeNull();
    expect(storeValueRefusal(`${fits}x`)).toBe("STORE_VALUE_TOO_LARGE");
  });

  concurrentTest(
    "may not hold a string that starts with a credential prefix",
    () => {
      for (const secret of [
        "ghp_abc",
        "github_pat_abc",
        "gho_abc",
        "xoxb-123",
        "sk-live",
        "AKIAABCDEFG",
        "ATATT3x",
      ]) {
        expect(storeValueLooksLikeSecret(secret)).toBe(true);
      }
      expect(
        storeValueLooksLikeSecret({ deep: { list: [1, ["ok", "sk-x"]] } }),
      ).toBe(true);
      expect(storeValueLooksLikeSecret([{ a: null }, { b: "ghp_1" }])).toBe(
        true,
      );
      expect(storeValueLooksLikeSecret({ ghp_key: 1 })).toBe(true);
      expect(storeValueRefusal({ token: "xoxp-1" })).toBe(
        "STORE_VALUE_LOOKS_LIKE_SECRET",
      );
    },
  );

  concurrentTest("passes strings that only contain a prefix later on", () => {
    expect(
      storeValueLooksLikeSecret({
        note: "see ghp_ docs",
        n: 1,
        b: true,
        z: null,
      }),
    ).toBe(false);
    expect(storeValueLooksLikeSecret(["task-1", "skip"])).toBe(false);
  });
});

describe("store TTL", () => {
  concurrentTest("is 60 seconds to 90 days, in whole seconds", () => {
    expect(isValidStoreTtlSeconds(STORE_TTL_MIN_SECONDS)).toBe(true);
    expect(isValidStoreTtlSeconds(STORE_TTL_MAX_SECONDS)).toBe(true);
    expect(STORE_TTL_MAX_SECONDS).toBe(7_776_000);
    expect(isValidStoreTtlSeconds(59)).toBe(false);
    expect(isValidStoreTtlSeconds(STORE_TTL_MAX_SECONDS + 1)).toBe(false);
    expect(isValidStoreTtlSeconds(120.5)).toBe(false);
  });
});

describe("store grants", () => {
  concurrentTest(
    "cover their own namespace only, and write implies read",
    () => {
      const grants = [
        { action: "write" as const, namespace: "a" },
        { action: "read" as const, namespace: "b" },
      ];
      expect(storeGrantsCover(grants, "read", "a")).toBe(true);
      expect(storeGrantsCover(grants, "write", "a")).toBe(true);
      expect(storeGrantsCover(grants, "read", "b")).toBe(true);
      expect(storeGrantsCover(grants, "write", "b")).toBe(false);
      expect(storeGrantsCover(grants, "read", "c")).toBe(false);
    },
  );
});

describe("StoreWritesRefusedError", () => {
  concurrentTest("takes the refusals' code when they share one", () => {
    const error = new StoreWritesRefusedError([
      { key: "a", code: "STORE_VERSION_CONFLICT" },
      { key: "b", code: "STORE_VERSION_CONFLICT" },
    ]);
    expect(error.code).toBe("STORE_VERSION_CONFLICT");
    expect(error.status).toBe(409);
  });

  concurrentTest(
    "is STORE_WRITES_REFUSED when they differ, listing each key",
    () => {
      const refusals = [
        { key: "a", code: "STORE_VERSION_CONFLICT" as const },
        { key: "b", code: "STORE_VALUE_TOO_LARGE" as const },
      ];
      const error = new StoreWritesRefusedError(refusals);
      expect(error.code).toBe("STORE_WRITES_REFUSED");
      expect(error.meta).toEqual({ refusals });
    },
  );
});
