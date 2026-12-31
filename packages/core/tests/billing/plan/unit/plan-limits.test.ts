import { describe, expect, test } from "bun:test";
import { PlanLimits, type PlanId } from "@/billing/plan/domain/plan-limits";
import { CoreValidationError } from "@/lib/errors";

const GIB = 1024 ** 3;

describe("plan limits", () => {
  test("exposes the free plan caps as data", () => {
    const limits = PlanLimits.for("free");

    expect(limits.maxWritesPerMonth).toBe(1000);
    expect(limits.maxReadsPerMonth).toBe(3000);
    expect(limits.maxStorageBytes).toBe(268435456);
    expect(limits.maxStorageBytes).toBe(GIB / 4);
    expect(limits.maxSignalTokensPerMonth).toBe(7_500);
    expect(limits.toJSON().maxSignalTokensPerMonth).toBe(7_500);
  });

  test("allowsSignalToken is true below the cap and false at/over it", () => {
    const limits = PlanLimits.for("free");

    expect(limits.allowsSignalToken(0)).toBe(true);
    expect(limits.allowsSignalToken(7_499)).toBe(true);
    expect(limits.allowsSignalToken(7_500)).toBe(false);
    expect(limits.allowsSignalToken(7_501)).toBe(false);
  });

  test("allowsWrite is true below the cap and false at/over it", () => {
    const limits = PlanLimits.for("free");

    expect(limits.allowsWrite(0)).toBe(true);
    expect(limits.allowsWrite(999)).toBe(true);
    expect(limits.allowsWrite(1000)).toBe(false);
    expect(limits.allowsWrite(1001)).toBe(false);
  });

  test("allowsRead is true below the cap and false at/over it", () => {
    const limits = PlanLimits.for("free");

    expect(limits.allowsRead(0)).toBe(true);
    expect(limits.allowsRead(2999)).toBe(true);
    expect(limits.allowsRead(3000)).toBe(false);
    expect(limits.allowsRead(3001)).toBe(false);
  });

  test("allowsBytes is true when the sum stays within the cap", () => {
    const limits = PlanLimits.for("free");

    expect(limits.allowsBytes(0, 0)).toBe(true);
    expect(limits.allowsBytes(0, GIB / 4)).toBe(true);
    expect(limits.allowsBytes(GIB / 4 - 1, 1)).toBe(true);
    expect(limits.allowsBytes(GIB / 4, 0)).toBe(true);
  });

  test("allowsBytes is false when the sum exceeds the cap", () => {
    const limits = PlanLimits.for("free");

    expect(limits.allowsBytes(GIB / 4, 1)).toBe(false);
    expect(limits.allowsBytes(GIB / 4 - 1, 2)).toBe(false);
    expect(limits.allowsBytes(0, GIB / 4 + 1)).toBe(false);
  });

  test("allowsStoreEntries is true while the entries fit the project cap", () => {
    const limits = PlanLimits.for("free");

    expect(limits.maxStoreEntriesPerProject).toBe(10_000);
    expect(limits.allowsStoreEntries(0, 10_000)).toBe(true);
    expect(limits.allowsStoreEntries(9_999, 1)).toBe(true);
    expect(limits.allowsStoreEntries(10_000, 0)).toBe(true);
    expect(limits.allowsStoreEntries(10_000, 1)).toBe(false);
    expect(limits.allowsStoreEntries(9_990, 11)).toBe(false);
  });

  test("allowsStoreEntries has no cap on the unlimited plan", () => {
    expect(
      PlanLimits.for("unlimited").allowsStoreEntries(1_000_000, 1_000_000),
    ).toBe(true);
  });

  test("allowsProjectFiles is true while the files fit the project cap", () => {
    const limits = PlanLimits.for("free");

    expect(limits.maxProjectFilesPerProject).toBe(5_000);
    expect(limits.allowsProjectFiles(0, 5_000)).toBe(true);
    expect(limits.allowsProjectFiles(4_999, 1)).toBe(true);
    expect(limits.allowsProjectFiles(5_000, 0)).toBe(true);
    expect(limits.allowsProjectFiles(5_000, 1)).toBe(false);
    expect(limits.allowsProjectFiles(4_990, 11)).toBe(false);
  });

  test("allowsProjectFiles has no cap on the unlimited plan", () => {
    expect(
      PlanLimits.for("unlimited").allowsProjectFiles(1_000_000, 1_000_000),
    ).toBe(true);
  });

  test("throws CoreValidationError for an unknown plan id", () => {
    expect(() => PlanLimits.for("enterprise" as PlanId)).toThrow(
      CoreValidationError,
    );

    try {
      PlanLimits.for("enterprise" as PlanId);
      throw new Error("expected PlanLimits.for to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CoreValidationError);
      expect((error as CoreValidationError).code).toBe("UNKNOWN_PLAN_ID");
    }
  });
});

describe("unlimited plan limits", () => {
  test("has no caps and serializes them as null", () => {
    const limits = PlanLimits.for("unlimited");

    expect(limits.toJSON()).toEqual({
      maxWritesPerMonth: null,
      maxReadsPerMonth: null,
      maxStorageBytes: null,
      maxSignalTokensPerMonth: null,
      maxStoreEntriesPerProject: null,
      maxProjectFilesPerProject: null,
    });
  });

  test("never blocks and never reports a reached cap", () => {
    const limits = PlanLimits.for("unlimited");
    const huge = Number.MAX_SAFE_INTEGER;

    expect(limits.allowsWrite(huge)).toBe(true);
    expect(limits.allowsRead(huge)).toBe(true);
    expect(limits.allowsSignalToken(huge)).toBe(true);
    expect(limits.allowsBytes(huge, GIB)).toBe(true);
    expect(limits.reachedWrites(huge)).toBe(false);
    expect(limits.reachedReads(huge)).toBe(false);
    expect(limits.reachedSignalTokens(huge)).toBe(false);
    expect(limits.reachedStorage(huge)).toBe(false);
  });
});
