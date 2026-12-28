import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { CONNECTORS, type Connector } from "../src/connectors";
import {
  compileConnector,
  compileConnectors,
} from "../src/definitions/steps/compile-connectors";

const FIXTURE = new URL("./fixtures/catalog-compiled.json", import.meta.url);

function compiledCatalog(): Record<string, unknown> {
  const compiled: Record<string, unknown> = {};
  for (const [id, connector] of Object.entries(CONNECTORS) as [
    string,
    Connector,
  ][]) {
    if (connector.backend === undefined) continue;
    compiled[id] = {
      connector: compileConnector(id, connector),
      mcp: compileConnectors({ [id]: connector }, "step"),
    };
  }
  return compiled;
}

describe("catalog connectors compile output", () => {
  test("every catalog connector compiles to the pinned server and checks", () => {
    const compiled = compiledCatalog();
    if (process.env["UPDATE_FIXTURES"] === "1") {
      writeFileSync(FIXTURE, `${JSON.stringify(compiled, null, 2)}\n`);
    }
    expect(Object.keys(compiled)).toHaveLength(Object.keys(CONNECTORS).length);
    expect(compiled).toEqual(
      JSON.parse(readFileSync(FIXTURE, "utf8")) as typeof compiled,
    );
  });
});
