/**
 * Shared-core is the pipeline language's home: the server, worker, CLI,
 * studio UI and the browser builder all run it. It depends on no server
 * package, and the pipeline and automation entrypoints stay loadable in a
 * browser.
 */
import { describe, expect, test } from "bun:test";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import manifest from "../package.json";

const SERVER_ONLY = [/^@scarn\/core$/, /^pg$/, /^drizzle-orm$/, /^@aws-sdk\//];
const BROWSER_ENTRYPOINTS = ["./pipelines", "./automations"] as const;
const nodeBuiltins = new Set(builtinModules);

function isNodeBuiltin(path: string) {
  return (
    path.startsWith("node:") ||
    path.startsWith("bun:") ||
    nodeBuiltins.has(path.split("/")[0] ?? "")
  );
}

describe("shared-core boundary", () => {
  test("depends on no server-only package", () => {
    const deps = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...("peerDependencies" in manifest
        ? (manifest.peerDependencies as Record<string, string>)
        : {}),
    });
    expect(
      deps.filter((dep) => SERVER_ONLY.some((pattern) => pattern.test(dep))),
    ).toEqual([]);
  });

  test.each(BROWSER_ENTRYPOINTS)(
    "%s reaches no Node builtin",
    async (route) => {
      const entrypoint = fileURLToPath(
        import.meta.resolve(`@scarn/shared-core/${route.slice(2)}`),
      );
      const result = await Bun.build({
        entrypoints: [entrypoint],
        target: "browser",
        metafile: true,
        throw: false,
      });
      const logs = result.logs.map((log) => log.message);
      expect(logs, logs.join("\n")).toEqual([]);
      expect(result.success).toBe(true);

      const imports = Object.entries(result.metafile?.inputs ?? {}).flatMap(
        ([file, input]) =>
          input.imports
            .filter((imported) => isNodeBuiltin(imported.path))
            .map((imported) => `${file} -> ${imported.path}`),
      );
      expect(imports).toEqual([]);
    },
  );
});
