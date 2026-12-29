import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifySdkVersion,
  type SdkVersionVerdict,
} from "../../../../src/pipelines/pipeline-definitions/domain/sdk-version-range";
import {
  checkInstalledSdkVersion,
  findInstalledSdk,
  SDK_VERSION_UNSUPPORTED,
  SdkVersionUnsupportedError,
} from "../../../../src/pipelines/pipeline-definitions/infra/check-installed-sdk-version";
import { installFakeSdk } from "../../../support/fake-installed-sdk";

const range = { min: "0.8.41", maxExclusive: "1.0.0" };

describe("classifySdkVersion", () => {
  test.each<[string, SdkVersionVerdict["kind"]]>([
    ["0.8.40", "too-old"],
    ["0.7.99", "too-old"],
    ["0.8.41", "supported"],
    ["0.9.3", "supported"],
    ["0.9.3-beta.1", "supported"],
    ["1.0.0", "too-new"],
    ["2.3.4", "too-new"],
    ["0.0.0", "dev-build"],
    ["0.0.0-local", "dev-build"],
    ["workspace", "dev-build"],
    ["unknown", "dev-build"],
  ])("%s is %s", (version, kind) => {
    expect(classifySdkVersion(version, range).kind).toBe(kind);
  });
});

describe("checkInstalledSdkVersion", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "scarn-sdk-version-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test("returns null when no SDK is installed", () => {
    expect(checkInstalledSdkVersion({ fromDir: root, stopAt: root })).toBe(
      null,
    );
  });

  test("passes a supported version", () => {
    const packageJsonPath = installFakeSdk(root, "0.9.0");
    expect(checkInstalledSdkVersion({ fromDir: root })).toEqual({
      version: "0.9.0",
      packageJsonPath,
    });
  });

  test("passes a workspace 0.0.0 build", () => {
    installFakeSdk(root, "0.0.0");
    expect(checkInstalledSdkVersion({ fromDir: root })?.version).toBe("0.0.0");
  });

  test("asks to upgrade the SDK when it is too old", () => {
    installFakeSdk(root, "0.8.40");
    let caught: unknown;
    try {
      checkInstalledSdkVersion({ fromDir: root });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SdkVersionUnsupportedError);
    const error = caught as SdkVersionUnsupportedError;
    expect(error.code).toBe(SDK_VERSION_UNSUPPORTED);
    expect(error.meta?.["fix"]).toBe("upgrade-sdk");
    expect(error.message).toContain("0.8.40");
    expect(error.message).toContain("Upgrade @scarn/sdk to >= 0.8.41");
    expect(error.message).toContain("npm install @scarn/sdk@latest");
  });

  test("asks to upgrade scarn when the SDK is newer than supported", () => {
    installFakeSdk(root, "1.2.0");
    expect(() => checkInstalledSdkVersion({ fromDir: root })).toThrow(
      /Upgrade scarn/u,
    );
  });

  test("finds the SDK in an ancestor's node_modules", () => {
    const packageJsonPath = installFakeSdk(root, "0.9.0");
    const nested = join(root, "a", "b", "c");
    mkdirSync(nested, { recursive: true });
    expect(findInstalledSdk(nested)).toEqual({
      version: "0.9.0",
      packageJsonPath,
    });
  });

  test("prefers the nearest node_modules", () => {
    installFakeSdk(root, "0.8.0");
    const nested = join(root, "packages", "builder");
    const packageJsonPath = installFakeSdk(nested, "0.9.0");
    expect(checkInstalledSdkVersion({ fromDir: nested })).toEqual({
      version: "0.9.0",
      packageJsonPath,
    });
  });

  test("stops walking at stopAt", () => {
    installFakeSdk(root, "0.8.0");
    const nested = join(root, "workspace", "src");
    mkdirSync(nested, { recursive: true });
    expect(findInstalledSdk(nested, { stopAt: join(root, "workspace") })).toBe(
      null,
    );
  });
});
