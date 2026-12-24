import { describe, expect, test } from "bun:test";
import type { ResolvedEnvironmentRef } from "@/common/contracts/environment";
import {
  CLI_UPGRADE_REQUIRED,
  IMAGE_RUNTIME_MIN_CLI_VERSION,
  imageRuntimeWorkerMisfit,
  isCliReleaseOlderThan,
} from "@/tasks/task-run/domain/image-runtime-cli-version";

const IMAGE = "oven/bun:1.4.4-debian";

const inlineImage: ResolvedEnvironmentRef = {
  kind: "inline",
  runtime: { kind: "image", ref: IMAGE },
};

const namedImage: ResolvedEnvironmentRef = {
  kind: "named",
  name: "bun",
  version: 1,
  content: { runtime: { kind: "image", ref: IMAGE } },
};

describe("isCliReleaseOlderThan", () => {
  test.each([
    ["0.8.36", "0.8.37", true],
    ["0.7.99", "0.8.0", true],
    ["0.8.37", "0.8.37", false],
    ["0.8.38", "0.8.37", false],
    ["0.9.0", "0.8.37", false],
    ["1.0.0", "0.8.37", false],
    ["0.8.36-alpha.1", "0.8.37", true],
  ])("%s against %s is %p", (version, min, older) => {
    expect(isCliReleaseOlderThan(version, min)).toBe(older);
  });

  test.each([
    [null],
    ["0.0.0"],
    ["0.0.0+dev.20261223120000.a1b2c3"],
    ["0.0.0-canary.abc1234"],
    ["0.8.36+dev.20261223120000.a1b2c3"],
    ["not-a-version"],
  ])("treats %p as current", (version) => {
    expect(isCliReleaseOlderThan(version, "0.8.37")).toBe(false);
  });
});

describe("imageRuntimeWorkerMisfit", () => {
  test.each([
    ["inline", inlineImage],
    ["named", namedImage],
  ])(
    "tells an old worker on an %s image environment to upgrade",
    (_kind, environment) => {
      const error = imageRuntimeWorkerMisfit({
        environment,
        cliVersion: "0.8.36",
      });
      expect(error?.code).toBe(CLI_UPGRADE_REQUIRED);
      expect(error?.status).toBe(422);
      expect(error?.message).toBe(
        `This step runs on the image runtime (${IMAGE}), which the worker's Scarn CLI 0.8.36 does not support. Upgrade the Scarn CLI to ${IMAGE_RUNTIME_MIN_CLI_VERSION} or later and restart the worker.`,
      );
    },
  );

  test.each([
    [IMAGE_RUNTIME_MIN_CLI_VERSION],
    ["0.0.0"],
    ["0.0.0+dev.20261223120000.a1b2c3"],
    [null],
  ])("lets a worker on %p run an image environment", (cliVersion) => {
    expect(
      imageRuntimeWorkerMisfit({ environment: inlineImage, cliVersion }),
    ).toBeNull();
  });

  test.each<[string, ResolvedEnvironmentRef]>([
    ["the repo default", null],
    [
      "a managed runtime",
      { kind: "inline", runtime: { kind: "managed", id: "bun1" } },
    ],
    ["a devcontainer", { kind: "inline", runtime: { kind: "devcontainer" } }],
    ["the host", { kind: "inline", runtime: { kind: "host" } }],
    ["no runtime", { kind: "inline" }],
    [
      "a missing named environment",
      { kind: "named", name: "gone", notFound: true },
    ],
    [
      "a named devcontainer",
      {
        kind: "named",
        name: "dc",
        version: 2,
        content: { runtime: { kind: "devcontainer" } },
      },
    ],
  ])("leaves an old worker on %s alone", (_label, environment) => {
    expect(
      imageRuntimeWorkerMisfit({ environment, cliVersion: "0.8.0" }),
    ).toBeNull();
  });
});
