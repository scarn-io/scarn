import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildReport } from "../../../src/report/index.mjs";

export function makeResult(changes = {}) {
  return {
    version: 1,
    title: "Total ignores the discount",
    issueUrl: "https://github.com/acme/shop/issues/12",
    status: "reproduced",
    tested: "1.2.0 (abc1234)",
    confidence: 0.95,
    summary: "The cart shows the full price.",
    expected: "The total is $80.",
    actual: "The total is $100.",
    steps: ["Open the cart", "Read the total"],
    environment: [{ name: "Browser", value: "Chromium 140" }],
    evidence: [
      { type: "transcript", path: "transcript.txt", caption: "The API call" },
    ],
    script: null,
    cause: null,
    workaround: null,
    related: [],
    test: null,
    missingDetails: [],
    limitations: [],
    ...changes,
  };
}

export async function makeFolder(t, result, files = {}) {
  const root = await mkdtemp(join(tmpdir(), "bug-repro-report-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const all = {
    "transcript.txt": "$ curl localhost/cart\ntotal: 80\n[exit 0]\n",
    "result.json": JSON.stringify(result),
    ...files,
  };
  for (const [name, content] of Object.entries(all)) {
    await mkdir(dirname(join(source, name)), { recursive: true });
    await writeFile(join(source, name), content);
  }
  return {
    root,
    source,
    resultPath: join(source, "result.json"),
    out: join(root, "report"),
  };
}

/** Builds and returns everything the command would have printed. */
export async function build(t, folder, out = folder.out, options) {
  const warn = t.mock.method(console, "warn", () => {});
  try {
    const { entry } = await buildReport(folder.resultPath, out, options);
    const printed = warn.mock.calls
      .map((call) => call.arguments.join(" "))
      .join("\n");
    return { entry, printed };
  } finally {
    warn.mock.restore();
  }
}

export async function listFiles(folder) {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .sort();
}
