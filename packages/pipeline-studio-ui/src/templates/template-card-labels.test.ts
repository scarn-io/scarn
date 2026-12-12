import { describe, expect, test } from "bun:test";
import {
  formatEntryKind,
  formatOptionalSettings,
  formatSetupLabel,
  formatStepCount,
  hasKeyConflicts,
} from "./template-card-labels";

const optional = (label: string) => ({ label, required: false });
const required = (label: string) => ({ label, required: true });

describe("formatStepCount", () => {
  test("counts every step the file exports", () => {
    expect(formatStepCount({ stepCount: 4 })).toBe("4 steps");
    expect(formatStepCount({ stepCount: 1 })).toBe("1 step");
  });
});

describe("formatEntryKind", () => {
  test("names what the written module defines", () => {
    expect(
      formatEntryKind({ entry: { kind: "pipeline", key: "wayfinder" } }),
    ).toBe("Pipeline");
    expect(
      formatEntryKind({ entry: { kind: "automation", key: "wayfinder" } }),
    ).toBe("Automation");
  });
});

describe("formatSetupLabel", () => {
  test("reads No setup when nothing is required", () => {
    expect(formatSetupLabel([])).toBe("No setup");
    expect(formatSetupLabel([optional("Planning guidance")])).toBe("No setup");
  });

  test("counts required settings", () => {
    expect(formatSetupLabel([required("App URL"), optional("Notes")])).toBe(
      "1 required setting",
    );
    expect(formatSetupLabel([required("App URL"), required("Login")])).toBe(
      "2 required settings",
    );
  });
});

describe("formatOptionalSettings", () => {
  test("lists optional parameters by label", () => {
    expect(formatOptionalSettings([required("App URL")])).toBeNull();
    expect(
      formatOptionalSettings([
        optional("Planning guidance"),
        required("App URL"),
        optional("Notes"),
      ]),
    ).toBe("Optional: Planning guidance, Notes");
  });
});

describe("hasKeyConflicts", () => {
  test("is true when the base key or a step key is taken", () => {
    const conflicts = {
      baseKeyTaken: false,
      takenStepKeys: [],
      nextBaseKey: "wayfinder",
    };
    expect(hasKeyConflicts({ conflicts })).toBe(false);
    expect(
      hasKeyConflicts({ conflicts: { ...conflicts, baseKeyTaken: true } }),
    ).toBe(true);
    expect(
      hasKeyConflicts({
        conflicts: { ...conflicts, takenStepKeys: ["wayfinder-plan"] },
      }),
    ).toBe(true);
  });
});
