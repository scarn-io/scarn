/**
 * The synthesized managed devcontainer config: the rendered JSON per
 * (identifier, lockfile), the written file and its path, and that the real
 * devcontainer patcher can still read what we wrote (it strips `//...` before
 * parsing, so the config must contain no `//`).
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { MANAGED_RUNTIME_IDS } from "@scarn/shared-core/environment";
import { PIPELINE_BUILDER_DIR } from "@scarn/sdk/push";
import { patchDevcontainerEnv } from "../../../../src/work/task-run/infra/local-project-runtime-environment-helpers";
import { PIPELINE_BUILDER_LOCKFILES } from "../../../../src/runtime/runtime-service/domain/pipeline-builder-lockfiles";
import {
  imageRuntimeConfigPath,
  managedRuntimeConfigPath,
  renderGeneratedDevcontainerConfig,
  renderImageRuntimeConfig,
  renderManagedRuntimeConfig,
  writeImageRuntimeConfig,
  writeManagedRuntimeConfig,
} from "../../../../src/runtime/runtime-service/infra/managed-runtime-config";

const LOCKFILE_CASES = [
  null,
  ...PIPELINE_BUILDER_LOCKFILES.map((lockfile) => lockfile.name),
] as const;

describe("renderManagedRuntimeConfig", () => {
  test("renders every (identifier, lockfile) pair", () => {
    const rendered = Object.fromEntries(
      MANAGED_RUNTIME_IDS.flatMap((id) =>
        LOCKFILE_CASES.map((lockfile) => [
          `${id} / ${lockfile ?? "no lockfile"}`,
          JSON.parse(
            renderManagedRuntimeConfig({
              id,
              lockfilePresence: new Set(lockfile ? [lockfile] : []),
              installPipelineBuilder: true,
            }),
          ) as unknown,
        ]),
      ),
    );

    expect(rendered).toMatchSnapshot();
  });

  test.each([...MANAGED_RUNTIME_IDS])(
    "%s renders no // anywhere, which the devcontainer patcher would strip",
    (id) => {
      for (const lockfile of LOCKFILE_CASES) {
        const text = renderManagedRuntimeConfig({
          id,
          lockfilePresence: new Set(lockfile ? [lockfile] : []),
          installPipelineBuilder: true,
        });

        expect(text).not.toContain("//");
      }
    },
  );

  test("carries no cache volume, mounts or env of its own", () => {
    const config = JSON.parse(
      renderManagedRuntimeConfig({
        id: "bun1",
        lockfilePresence: new Set(),
        installPipelineBuilder: true,
      }),
    ) as Record<string, unknown>;

    expect(Object.keys(config).sort()).toEqual([
      "image",
      "name",
      "onCreateCommand",
      "remoteUser",
    ]);
  });

  test("an agent step's config installs nothing", () => {
    const config = JSON.parse(
      renderManagedRuntimeConfig({
        id: "bun1",
        lockfilePresence: new Set(["bun.lock"]),
        installPipelineBuilder: false,
      }),
    ) as Record<string, unknown>;

    expect(config).toEqual({
      name: "scarn-managed-bun1",
      image: "oven/bun:1.4.4-debian",
      remoteUser: "bun",
    });
  });
});

describe("managedRuntimeConfigPath", () => {
  test.each([...MANAGED_RUNTIME_IDS])(
    "%s lives at a devcontainer.json under the managed directory",
    (id) => {
      expect(managedRuntimeConfigPath(id)).toBe(
        `.scarn/managed-devcontainers/${id}/devcontainer.json`,
      );
    },
  );
});

describe("renderImageRuntimeConfig", () => {
  test("renders the image as built: no remoteUser, no setup command", () => {
    expect(
      renderImageRuntimeConfig(
        "ghcr.io/acme/agent:1.2@sha256:" + "a".repeat(64),
      ),
    ).toMatchSnapshot();
  });

  test("renders no // for a registry-with-port ref", () => {
    expect(
      renderImageRuntimeConfig("localhost:5000/team/agent:latest"),
    ).not.toContain("//");
  });
});

describe("renderGeneratedDevcontainerConfig", () => {
  test("refuses a config containing //", () => {
    expect(() =>
      renderGeneratedDevcontainerConfig({
        name: "x",
        image: "img",
        onCreateCommand: "curl https://example.com",
      }),
    ).toThrow('rendered a config containing "//"');
  });
});

describe("imageRuntimeConfigPath", () => {
  test("the same ref always gives the same path", () => {
    expect(imageRuntimeConfigPath("node:24")).toBe(
      imageRuntimeConfigPath("node:24"),
    );
  });

  test("different refs give different paths", () => {
    expect(imageRuntimeConfigPath("node:24")).not.toBe(
      imageRuntimeConfigPath("node:22"),
    );
  });

  test("lives under the managed directory, keyed by a 12-char sha256 prefix", () => {
    expect(imageRuntimeConfigPath("node:24")).toMatch(
      /^\.scarn\/managed-devcontainers\/image-[0-9a-f]{12}\/devcontainer\.json$/,
    );
  });
});

describe("writeImageRuntimeConfig", () => {
  let workspacePath: string;

  beforeEach(async () => {
    workspacePath = await mkdtemp(path.join(os.tmpdir(), "image-config-"));
  });

  afterEach(async () => {
    await rm(workspacePath, { recursive: true, force: true });
  });

  test("writes the config into the clone and the env patcher can extend it", async () => {
    const relativePath = await writeImageRuntimeConfig({
      workspacePath,
      ref: "node:24",
    });

    expect(relativePath).toBe(imageRuntimeConfigPath("node:24"));
    await patchDevcontainerEnv(workspacePath, relativePath, { API_KEY: "k" });
    const patched = JSON.parse(
      await readFile(path.join(workspacePath, relativePath), "utf8"),
    ) as Record<string, unknown>;
    expect(patched).toEqual({
      name: "scarn-image",
      image: "node:24",
      containerEnv: { API_KEY: "k" },
    });
  });
});

describe("writeManagedRuntimeConfig", () => {
  let workspacePath: string;

  beforeEach(async () => {
    workspacePath = await mkdtemp(path.join(os.tmpdir(), "managed-config-"));
    await mkdir(path.join(workspacePath, PIPELINE_BUILDER_DIR), {
      recursive: true,
    });
  });

  afterEach(async () => {
    await rm(workspacePath, { recursive: true, force: true });
  });

  test("writes the config into the clone and returns its relative path", async () => {
    const relativePath = await writeManagedRuntimeConfig({
      workspacePath,
      id: "bun1",
      installPipelineBuilder: true,
    });

    expect(relativePath).toBe(
      ".scarn/managed-devcontainers/bun1/devcontainer.json",
    );
    const written = JSON.parse(
      await readFile(path.join(workspacePath, relativePath), "utf8"),
    ) as { image: string; remoteUser: string };
    expect(written).toMatchObject({
      image: "oven/bun:1.4.4-debian",
      remoteUser: "bun",
    });
  });

  test("chooses the install from the lockfile the clone carries", async () => {
    await writeFile(
      path.join(workspacePath, PIPELINE_BUILDER_DIR, "pnpm-lock.yaml"),
      "lockfileVersion: 9\n",
    );

    const relativePath = await writeManagedRuntimeConfig({
      workspacePath,
      id: "node24",
      installPipelineBuilder: true,
    });

    const written = JSON.parse(
      await readFile(path.join(workspacePath, relativePath), "utf8"),
    ) as { onCreateCommand: string };
    expect(written.onCreateCommand).toBe(
      "cd .scarn/pipeline-builder && corepack pnpm install --prod",
    );
  });

  test("a clone with no lockfile gets a plain install", async () => {
    const relativePath = await writeManagedRuntimeConfig({
      workspacePath,
      id: "bun1",
      installPipelineBuilder: true,
    });

    const written = JSON.parse(
      await readFile(path.join(workspacePath, relativePath), "utf8"),
    ) as { onCreateCommand: string };
    expect(written.onCreateCommand).toBe(
      "cd .scarn/pipeline-builder && bun install --production && rm -f bun.lock",
    );
  });

  test("a clone with no pipeline-builder directory still gets a config", async () => {
    await rm(path.join(workspacePath, PIPELINE_BUILDER_DIR), {
      recursive: true,
    });

    const relativePath = await writeManagedRuntimeConfig({
      workspacePath,
      id: "node24",
      installPipelineBuilder: true,
    });

    expect(relativePath).toBe(
      ".scarn/managed-devcontainers/node24/devcontainer.json",
    );
  });

  test("the devcontainer env patcher can read and extend the written config", async () => {
    const relativePath = await writeManagedRuntimeConfig({
      workspacePath,
      id: "bun1",
      installPipelineBuilder: true,
    });

    await patchDevcontainerEnv(workspacePath, relativePath, { API_KEY: "k" });

    const patched = JSON.parse(
      await readFile(path.join(workspacePath, relativePath), "utf8"),
    ) as { containerEnv: Record<string, string>; image: string };
    expect(patched.containerEnv).toEqual({ API_KEY: "k" });
    expect(patched.image).toBe("oven/bun:1.4.4-debian");
  });
});
