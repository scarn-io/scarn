import { describe, expect, test } from "bun:test";
import {
  formatRunningNow,
  formatStartDuration,
  formatStepCount,
  runtimeLabel,
} from "./environment-format";

describe("runtimeLabel", () => {
  test("shows the image ref for an image runtime", () => {
    expect(runtimeLabel({ kind: "image", ref: "ghcr.io/acme/ci:1.2" })).toEqual(
      { kind: "Image", detail: "ghcr.io/acme/ci:1.2", mono: true },
    );
  });

  test("shows the managed runtime id", () => {
    expect(runtimeLabel({ kind: "managed", id: "bun1" })).toEqual({
      kind: "Managed",
      detail: "bun1",
      mono: true,
    });
  });

  test("shows the devcontainer config path, or the repo's devcontainer", () => {
    expect(
      runtimeLabel({
        kind: "devcontainer",
        config: ".devcontainer/ci/devcontainer.json",
      }).detail,
    ).toBe(".devcontainer/ci/devcontainer.json");
    expect(runtimeLabel({ kind: "devcontainer" })).toEqual({
      kind: "Devcontainer",
      detail: "Repo devcontainer",
      mono: false,
    });
  });

  test("labels host and a missing runtime", () => {
    expect(runtimeLabel({ kind: "host" }).detail).toBe("Host");
    expect(runtimeLabel(undefined).detail).toBe("Repo default");
  });
});

describe("formatStartDuration", () => {
  test("shows a dash without a median", () => {
    expect(formatStartDuration(null)).toBe("—");
  });

  test("formats sub-second, seconds, minutes and hours", () => {
    expect(formatStartDuration(850)).toBe("850ms");
    expect(formatStartDuration(42_000)).toBe("42s");
    expect(formatStartDuration(42_400)).toBe("42s");
    expect(formatStartDuration(65_000)).toBe("1m 05s");
    expect(formatStartDuration(59_600)).toBe("1m 00s");
    expect(formatStartDuration(3_720_000)).toBe("1h 02m");
  });
});

describe("counts", () => {
  test("pluralises steps", () => {
    expect(formatStepCount(0)).toBe("0 steps");
    expect(formatStepCount(1)).toBe("1 step");
    expect(formatStepCount(3)).toBe("3 steps");
  });

  test("says None when nothing is running", () => {
    expect(formatRunningNow(0)).toBe("None");
    expect(formatRunningNow(2)).toBe("2 running");
  });
});
