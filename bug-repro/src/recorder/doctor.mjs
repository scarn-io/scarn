/** `bug-repro doctor`: says which tools are missing and how to get them. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { firstLine, launchBrowser } from "./util.mjs";

const run = promisify(execFile);

const CHECKS = [
  {
    name: "Chromium",
    fix: "run `npx playwright install --with-deps chromium`",
    check: async () => (await launchBrowser()).close(),
  },
  {
    name: "ffmpeg",
    fix: "install ffmpeg with libx264, e.g. `apt-get install ffmpeg` or `brew install ffmpeg`",
    async check() {
      const { stdout } = await run("ffmpeg", ["-hide_banner", "-encoders"]);
      if (!/\blibx264\b/u.test(stdout))
        throw new Error("built without libx264");
    },
  },
  {
    name: "ttyd",
    fix: "put a binary from https://github.com/tsl0922/ttyd/releases on PATH, or `brew install ttyd`",
    check: () => run("ttyd", ["--version"]),
  },
];

export async function doctor() {
  let missing = 0;
  for (const { name, fix, check } of CHECKS) {
    try {
      await check();
      console.log(`${name}: ok`);
    } catch (error) {
      missing += 1;
      const why = error.code === "ENOENT" ? "not found" : firstLine(error);
      console.error(`${name}: ${why}. To fix: ${fix}`);
    }
  }
  return missing === 0 ? 0 : 1;
}
