import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type PackageJson,
  publishedExports,
  withDistExportsPackage,
} from "../script/package-with-dist-exports";

type Manifest = {
  exports: Record<string, { types: string }>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

test("packed SDK installs the external types referenced by public declarations", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "scarn-sdk-package-"));
  const fixture = join(workspace, "sdk");
  const sourceManifest = await Bun.file(
    new URL("../package.json", import.meta.url),
  ).text();

  try {
    const { catalog } = (await Bun.file(
      new URL("../../../../package.json", import.meta.url),
    ).json()) as { catalog: Record<string, string> };
    await Bun.write(
      join(workspace, "package.json"),
      JSON.stringify({ private: true, workspaces: ["sdk"], catalog }),
    );
    await Bun.write(join(fixture, "package.json"), sourceManifest);
    await Bun.write(join(fixture, "dist/automations/index.js"), "export {};\n");
    await Bun.write(
      join(fixture, "dist/automations/index.d.ts"),
      'export type { WebhookEventMap } from "@octokit/webhooks-types";\n',
    );

    const tarball = join(fixture, "sdk.tgz");
    await withDistExportsPackage(fixture, async () => {
      const packed = Bun.spawn(
        ["bun", "pm", "pack", "--quiet", "--filename", tarball],
        { cwd: fixture, stdout: "pipe", stderr: "pipe" },
      );
      const error = await new Response(packed.stderr).text();
      expect(await packed.exited, error).toBe(0);
    });

    const unpack = Bun.spawn(["tar", "-xOf", tarball, "package/package.json"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const manifest = (await new Response(unpack.stdout).json()) as Manifest;
    expect(await unpack.exited).toBe(0);
    expect(manifest.exports["./automations"]?.types).toBe(
      "./dist/automations/index.d.ts",
    );
    expect(manifest.exports).not.toHaveProperty("./defaults");
    expect(manifest).not.toHaveProperty("scarn");
    expect(manifest.dependencies["@octokit/webhooks-types"]).toBe(
      (JSON.parse(sourceManifest) as Manifest).dependencies[
        "@octokit/webhooks-types"
      ],
    );
    expect(manifest.dependencies["@octokit/webhooks-types"]).toBeString();
    expect(manifest.devDependencies).not.toHaveProperty("@octokit/webhooks-types");
    expect(await Bun.file(join(fixture, "package.json")).text()).toBe(
      sourceManifest,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("published exports drop the workspace-only routes and keep the rest", async () => {
  const pkg = (await Bun.file(
    new URL("../package.json", import.meta.url),
  ).json()) as PackageJson;
  const workspaceOnly = pkg.scarn?.workspaceOnlyExports ?? [];
  const exported = Object.keys(pkg.exports);

  expect(workspaceOnly.filter((key) => !exported.includes(key))).toEqual([]);
  expect(new Set(workspaceOnly).size).toBe(workspaceOnly.length);

  const published = Object.keys(publishedExports(pkg)).sort();
  expect(published).toEqual(
    exported.filter((key) => !workspaceOnly.includes(key)).sort(),
  );
  expect(published).toEqual([
    ".",
    "./automations",
    "./client",
    "./code-step-lookup",
    "./concurrency-groups",
    "./connectors",
    "./environments",
    "./eslint",
    "./library",
    "./library/github",
    "./library/jira",
    "./pipelines",
    "./push",
    "./steps",
    "./testing",
  ]);
});
