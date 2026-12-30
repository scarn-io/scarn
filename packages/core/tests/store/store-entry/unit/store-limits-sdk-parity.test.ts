import { describe, expect, test } from "bun:test";
import * as sdk from "@scarn/sdk/steps/store-limits";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import * as core from "@scarn/core/store/store-entry/domain/store-entry";
import { STORE_LIST_PAGE_SIZE } from "@scarn/core/store/store-entry/contracts/store-entry-limits";
import { storeGrantsOf } from "@scarn/core/tasks/task/domain/grants";

describe("the SDK's copy of the store limits", () => {
  test("matches the server's", () => {
    expect(sdk.STORE_VALUE_MAX_BYTES).toBe(core.STORE_VALUE_MAX_BYTES);
    expect(sdk.STORE_MAX_WRITES_PER_APPLY).toBe(core.STORE_MAX_WRITES_PER_APPLY);
    expect(sdk.STORE_RUN_CALL_LIMIT).toBe(core.STORE_RUN_CALL_LIMIT);
    expect(sdk.STORE_LIST_PAGE_SIZE).toBe(STORE_LIST_PAGE_SIZE);
    expect(sdk.STORE_TTL_MIN_SECONDS).toBe(core.STORE_TTL_MIN_SECONDS);
    expect(sdk.STORE_TTL_MAX_SECONDS).toBe(core.STORE_TTL_MAX_SECONDS);
    expect(sdk.STORE_NAMESPACE_MAX_LENGTH).toBe(core.STORE_NAMESPACE_MAX_LENGTH);
    expect(sdk.STORE_KEY_MAX_LENGTH).toBe(core.STORE_KEY_MAX_LENGTH);
    expect([...sdk.STORE_SECRET_PREFIXES]).toEqual([
      ...core.STORE_SECRET_PREFIXES,
    ]);
    expect(sdk.STORE_ERROR_CODES).toEqual(core.STORE_ERROR_CODES);
  });

  test("checks keys, namespaces, TTLs and values as the server does", () => {
    for (const value of ["a", "", "A", "x".repeat(101), "github.sync", "a b"]) {
      expect(sdk.isStoreNamespace(value)).toBe(core.isStoreNamespace(value));
    }
    for (const value of ["k", "", "x".repeat(201), "é".repeat(200), "a\u0001"]) {
      expect(sdk.isStoreKey(value)).toBe(core.isStoreKey(value));
    }
    for (const ttl of [59, 60, 1.5, 7_776_000, 7_776_001]) {
      expect(sdk.isValidStoreTtlSeconds(ttl)).toBe(
        core.isValidStoreTtlSeconds(ttl),
      );
    }
    const values: AnyJsonValue[] = [
      { token: "ghp_abc" },
      { sk_ok: ["AKIA1"] },
      { "xoxb-key": 1 },
      { fine: "value" },
      "é",
    ];
    for (const value of values) {
      expect(sdk.storeValueLooksLikeSecret(value)).toBe(
        core.storeValueLooksLikeSecret(value),
      );
      expect(sdk.storeValueSizeBytes(value)).toBe(
        core.storeValueSizeBytes(value),
      );
    }
  });
});

describe("storeGrantsOf", () => {
  test("keeps one grant per namespace, write over read, and skips other grants", () => {
    expect(
      storeGrantsOf([
        { resource: "store", action: "read", namespace: "digest" },
        { resource: "workItem", action: "read", scope: "project" },
        { resource: "store", action: "write", namespace: "digest" },
        { resource: "store", action: "read", namespace: "digest" },
        { resource: "store", action: "read", namespace: "github.sync" },
      ]),
    ).toEqual([
      { action: "write", namespace: "digest" },
      { action: "read", namespace: "github.sync" },
    ]);
  });
});
