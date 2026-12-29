/**
 * The `@scarn/sdk` root is the authoring contract: it carries every name
 * rendered custom setups import, and it stays loadable outside Node.
 */
import { describe, expect, test } from "bun:test";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import * as root from "../src/index";
import { MODULES, SDK } from "../src/render/custom-setup-model";

const entrypoint = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const nodeBuiltins = new Set(builtinModules);

function isNodeBuiltin(path: string) {
  return path.startsWith("node:") || nodeBuiltins.has(path.split("/")[0] ?? "");
}

describe("@scarn/sdk root", () => {
  test("exports every name rendered code imports from it", () => {
    const rendered = Object.keys(MODULES[SDK] ?? {});
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.filter((name) => !(name in root))).toEqual([]);
  });

  test("reaches no Node builtin", async () => {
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
    const inputs = Object.keys(result.metafile?.inputs ?? {}).filter((file) =>
      /(^|\/)(node:|node_modules\/node-|bun:)/.test(file),
    );
    expect([...imports, ...inputs]).toEqual([]);
  });
});
