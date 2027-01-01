#!/usr/bin/env node
import { parseArgs } from "node:util";

const USAGE = `bug-repro: record a bug and build a report from the evidence

  bug-repro doctor
      Check that the browser, ffmpeg and ttyd are ready.

  bug-repro record <script.mjs> --out <folder>
      Run a recording script and make the video.
      Exit 0: the bug is present. 1: it is not. 2: the script broke.

  bug-repro compose <folder>
      Make the video again from a recording, without rerunning the script.

  bug-repro report <result.json> --out <folder> [--include-code]
      Check the result and build a self-contained HTML report.
      --include-code: also publish the likely cause, the recording script and
      the failing test. Only for code that is public.
`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    "include-code": { type: "boolean", default: false },
    help: { type: "boolean", short: "h" },
  },
});
const [command, target] = positionals;

function need(value, what) {
  if (value) return value;
  throw new Error(`Missing ${what}.\n\n${USAGE}`);
}

const commands = {
  async doctor() {
    const { doctor } = await import("./recorder/doctor.mjs");
    return doctor();
  },
  async record() {
    const { recordScript } = await import("./recorder/index.mjs");
    return recordScript(
      need(target, "a recording script"),
      need(values.out, "--out"),
    );
  },
  async compose() {
    const { compose } = await import("./recorder/compose.mjs");
    const video = await compose(need(target, "a recording folder"));
    console.log(`${video.out} (${video.seconds.toFixed(1)}s)`);
    return 0;
  },
  async report() {
    const { buildReport } = await import("./report/index.mjs");
    const report = await buildReport(
      need(target, "result.json"),
      need(values.out, "--out"),
      { includeCode: values["include-code"] },
    );
    console.log(report.entry);
    return 0;
  },
};

if (values.help || command === undefined) {
  console.log(USAGE);
  process.exitCode = values.help ? 0 : 2;
} else if (!Object.hasOwn(commands, command)) {
  console.error(`Unknown command: ${command}\n\n${USAGE}`);
  process.exitCode = 2;
} else {
  try {
    process.exitCode = await commands[command]();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  }
}
