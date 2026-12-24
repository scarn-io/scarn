import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  classifyImageRuntimeFailure,
  ImageRuntimePullError,
  ImageRuntimeShellMissingError,
  imageRegistryHost,
  toImageRuntimeError,
} from "../../../../src/runtime/runtime-service/infra/image-runtime-errors";
import { withImageRuntimeErrors } from "../../../../src/work/task-run/infra/local-project-runtime-environment-helpers";

/**
 * Fixtures are trimmed real `devcontainer up --log-format json` output
 * (@devcontainers/cli 0.86.0, Docker 29.8, arm64 host).
 */
function fixture(name: string): string {
  return readFileSync(
    path.join(import.meta.dir, "fixtures", "image-pull", `${name}.txt`),
    "utf8",
  );
}

function cliError(output: string, summary: string): Error {
  const inner = new Error(`devcontainer CLI exited with code 1: ${summary}`);
  (inner as Error & { rawOutput: string }).rawOutput = output;
  return new Error(`Failed to launch devcontainer: ${inner.message}`, {
    cause: inner,
  });
}

describe("classifyImageRuntimeFailure", () => {
  it("classifies a registry denial for a missing ghcr image as access denied", () => {
    expect(classifyImageRuntimeFailure(fixture("ghcr-denied"))).toEqual({
      kind: "access_denied",
      detail: "Error response from daemon: error from registry: denied",
      platform: null,
    });
  });

  it("classifies Docker Hub's pull access denied as access denied", () => {
    const failure = classifyImageRuntimeFailure(
      fixture("dockerhub-pull-access-denied"),
    );
    expect(failure?.kind).toBe("access_denied");
    expect(failure?.detail).toContain(
      "repository does not exist or may require 'docker login'",
    );
  });

  it("classifies a missing platform build and names the platform", () => {
    const failure = classifyImageRuntimeFailure(fixture("platform-mismatch"));
    expect(failure?.kind).toBe("platform");
    expect(failure?.detail).toContain(
      "no matching manifest for linux/arm64/v8",
    );
    expect(failure && "platform" in failure ? failure.platform : null).toBe(
      "linux/arm64/v8",
    );
  });

  it("classifies an image without /bin/sh", () => {
    expect(classifyImageRuntimeFailure(fixture("no-shell"))?.kind).toBe(
      "no_shell",
    );
  });

  it("classifies a docker exec that cannot find sh", () => {
    const message =
      'Command failed: docker exec abc sh -lc mkdir\nOCI runtime exec failed: exec failed: unable to start container process: exec: "sh": executable file not found in $PATH: unknown';
    expect(classifyImageRuntimeFailure(message)?.kind).toBe("no_shell");
  });

  // Documented Docker messages not captured locally.
  it.each<[string, string]>([
    [
      "Error response from daemon: manifest for ghcr.io/acme/app:9 not found: manifest unknown: manifest unknown",
      "not_found",
    ],
    [
      'Error response from daemon: Head "https://ghcr.io/v2/acme/app/manifests/1": unauthorized',
      "access_denied",
    ],
    [
      'Error response from daemon: Get "https://registry.example.com/v2/": no basic auth credentials; authentication required',
      "access_denied",
    ],
    [
      "WARNING: Error response from daemon: The requested image's platform (linux/amd64) does not match the detected host platform (linux/arm64/v8) and no specific platform was requested",
      "platform",
    ],
  ])("classifies %s", (line, kind) => {
    expect(classifyImageRuntimeFailure(line)?.kind as string).toBe(kind);
  });

  it("ignores the CLI's own manifest lookup noise", () => {
    const output = [
      '{"type":"text","level":3,"text":"Error fetching image details: No manifest found for docker.io/library/alpine:3.20."}',
      '{"type":"text","level":5,"text":"Error response from daemon: No such image: alpine:3.20"}',
      '{"outcome":"error","message":"postCreateCommand failed.","description":"postCreateCommand failed."}',
    ].join("\n");
    expect(classifyImageRuntimeFailure(output)).toBeNull();
  });
});

describe("imageRegistryHost", () => {
  it.each([
    ["alpine:3.20", null],
    ["acme/app:1", null],
    ["ghcr.io/acme/app:1", "ghcr.io"],
    ["localhost:5000/app", "localhost:5000"],
  ])("%s -> %s", (ref, host) => {
    expect(imageRegistryHost(ref)).toBe(host);
  });
});

describe("toImageRuntimeError", () => {
  it("wraps a launch failure in an ImageRuntimePullError naming the ref and docker login", () => {
    const error = cliError(
      fixture("ghcr-denied"),
      "An error occurred setting up the container.",
    );
    const wrapped = toImageRuntimeError(
      error,
      "ghcr.io/scarn-nonexistent/nope:1",
    );
    expect(wrapped).toBeInstanceOf(ImageRuntimePullError);
    const pullError = wrapped as ImageRuntimePullError;
    expect(pullError.reason).toBe("access_denied");
    expect(pullError.message).toContain("ghcr.io/scarn-nonexistent/nope:1");
    expect(pullError.message).toContain("docker login ghcr.io");
    expect(pullError.message).toContain("worker machine");
    expect(pullError.cause).toBe(error);
  });

  it("names the platform for a platform mismatch", () => {
    const wrapped = toImageRuntimeError(
      cliError(fixture("platform-mismatch"), "x"),
      "amd64/alpine:3.20",
    ) as Error;
    expect(wrapped).toBeInstanceOf(ImageRuntimePullError);
    expect(wrapped.message).toContain("amd64/alpine:3.20");
    expect(wrapped.message).toContain("linux/arm64/v8");
  });

  it("names the image when it has no sh", () => {
    const wrapped = toImageRuntimeError(
      cliError(fixture("no-shell"), "x"),
      "gcr.io/distroless/static:nonroot",
    ) as Error;
    expect(wrapped).toBeInstanceOf(ImageRuntimeShellMissingError);
    expect(wrapped.message).toBe(
      "Image gcr.io/distroless/static:nonroot has no POSIX sh; Scarn needs /bin/sh in the image to start the agent.",
    );
  });

  it("reads a docker exec error's stderr", () => {
    const error = Object.assign(new Error("Command failed: docker exec"), {
      stderr:
        'OCI runtime exec failed: exec failed: unable to start container process: exec: "sh": executable file not found in $PATH: unknown',
    });
    expect(toImageRuntimeError(error, "scratch-app:1")).toBeInstanceOf(
      ImageRuntimeShellMissingError,
    );
  });

  it("returns an unrelated error unchanged", () => {
    const error = new Error("postCreateCommand failed.");
    expect(toImageRuntimeError(error, "alpine:3.20")).toBe(error);
  });
});

describe("withImageRuntimeErrors", () => {
  const failing = (): Promise<never> =>
    Promise.reject(cliError(fixture("dockerhub-pull-access-denied"), "x"));

  async function caught(run: Promise<never>): Promise<Error | null> {
    try {
      await run;
      return null;
    } catch (error) {
      return error instanceof Error ? error : null;
    }
  }

  it("rethrows an image runtime's pull failure as ImageRuntimePullError", async () => {
    const error = await caught(
      withImageRuntimeErrors(
        { kind: "image", ref: "scarnnonexistent123/nope:1" },
        failing(),
      ),
    );
    expect(error).toBeInstanceOf(ImageRuntimePullError);
    expect(error?.message).toContain("`docker login`");
  });

  it("leaves other runtimes' errors unchanged", async () => {
    const error = await caught(
      withImageRuntimeErrors({ kind: "managed", id: "node24" }, failing()),
    );
    expect(error?.message).toContain("Failed to launch devcontainer");
    expect(error).not.toBeInstanceOf(ImageRuntimePullError);
  });
});
