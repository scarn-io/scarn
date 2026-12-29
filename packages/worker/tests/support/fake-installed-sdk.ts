import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Writes `<dir>/node_modules/@scarn/sdk/package.json` at `version`. */
export function installFakeSdk(dir: string, version: string): string {
  const sdkDir = join(dir, "node_modules", "@scarn", "sdk");
  mkdirSync(sdkDir, { recursive: true });
  const packageJsonPath = join(sdkDir, "package.json");
  writeFileSync(
    packageJsonPath,
    JSON.stringify({ name: "@scarn/sdk", version }),
    "utf8",
  );
  return packageJsonPath;
}
