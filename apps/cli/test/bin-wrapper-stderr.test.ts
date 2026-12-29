import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

/**
 * `scarn … | jq` must only ever see command output on stdout, so the npm
 * wrapper (`bin/scarn`) writes its own failures to stderr.
 */

const WRAPPER = resolve(import.meta.dir, "../bin/scarn");

describe("bin/scarn wrapper", () => {
  test("a wrapper failure piped through | cat leaves stdout empty", () => {
    const result = spawnSync("sh", ["-c", `node "${WRAPPER}" --help | cat`], {
      encoding: "utf8",
      env: { ...process.env, SCARN_PLATFORM: "plan9" },
    });

    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unsupported platform or architecture");
  });
});
