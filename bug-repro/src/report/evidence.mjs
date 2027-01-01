import { readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";

const MIB = 1024 * 1024;
const MAX_FILES = 1000;
const MAX_FILE_BYTES = 100 * MIB;
const MAX_TOTAL_BYTES = 250 * MIB;

const TEXT_TYPES = new Set([
  "transcript",
  "log",
  "script",
  "test",
  "test-output",
]);
const EXTENSIONS = {
  video: [".mp4", ".webm"],
  screenshot: [".png", ".jpg", ".jpeg", ".webp", ".gif"],
  transcript: [".txt", ".log"],
  log: [".txt", ".log", ".json", ".jsonl"],
  script: [".mjs", ".js"],
  test: [".diff", ".patch"],
  "test-output": [".txt", ".log"],
};

export function isInside(parent, child) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

const codeFiles = ({ script, test }) => [
  ...(script === null
    ? []
    : [
        { type: "script", path: script, caption: "", what: "recording script" },
      ]),
  ...(test === null
    ? []
    : [
        { type: "test", path: test.patch, caption: "", what: "failing test" },
        {
          type: "test-output",
          path: test.output,
          caption: "",
          what: "test output",
        },
      ]),
];

/** What may not be listed as evidence, whatever it is called there. */
async function reservedFiles(code, root, resultPath) {
  const files = [{ what: "result file", info: await stat(resultPath) }];
  for (const { what, path } of code) {
    try {
      files.push({ what, info: await stat(join(root, path)) });
    } catch {
      // A missing file can't be published by mistake.
    }
  }
  return files;
}

async function inspect({ type, path, caption }, index, root, reserved) {
  let source;
  let info;
  try {
    source = await realpath(join(root, path));
    info = await stat(source);
  } catch (error) {
    throw new Error(
      error.code === "ENOENT" ? "the file doesn't exist" : "can't be read",
    );
  }
  if (!isInside(root, source)) throw new Error("is outside the result folder");
  if (!info.isFile()) throw new Error("isn't a file");

  const allowed = EXTENSIONS[type];
  // A link's own name can hide what it points to, so both names are checked.
  if (
    ![path, source].every((name) =>
      allowed.includes(extname(name).toLowerCase()),
    )
  ) {
    throw new Error(`a ${type} must be one of ${allowed.join(", ")}`);
  }
  const found = reserved.find((file) => sameFile(file.info, info));
  if (found) throw new Error(`is the ${found.what}, which isn't evidence`);
  if (info.size > MAX_FILE_BYTES) throw new Error("is larger than 100 MiB");

  const isText = TEXT_TYPES.has(type);
  // Neutral names keep local paths out of the report. Text is always .txt so
  // that no server treats it as a page.
  const extension = isText ? ".txt" : extname(path).toLowerCase();
  return {
    type,
    path,
    caption,
    source,
    isText,
    size: info.size,
    file: `${type}-${index + 1}${extension}`,
  };
}

async function readText(item) {
  const bytes = await readFile(item.source);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("isn't UTF-8 text, so it can't be scanned");
  }
  if (text.includes("\0")) {
    throw new Error("contains binary data, so it can't be scanned");
  }
  return { ...item, bytes, text };
}

async function collect(items, read) {
  const problems = [];
  const done = [];
  for (const [index, item] of items.entries()) {
    try {
      done.push(await read(item, index));
    } catch (error) {
      const name = item.what ?? `evidence[${index}]`;
      problems.push(`  - ${name} (${item.path}): ${error.message}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`Some evidence can't be used:\n${problems.join("\n")}`);
  }
  return done;
}

export function checkLimits(evidence, htmlBytes) {
  if (evidence.length + 1 > MAX_FILES) {
    throw new Error(
      `The report would have ${evidence.length + 1} files. The limit is ${MAX_FILES}.`,
    );
  }
  if (htmlBytes > MAX_FILE_BYTES) {
    throw new Error("The report page would be larger than 100 MiB.");
  }
  const total = evidence.reduce((sum, item) => sum + item.size, htmlBytes);
  if (total > MAX_TOTAL_BYTES) {
    throw new Error(
      `The report would be ${Math.ceil(total / MIB)} MiB. The limit is 250 MiB.`,
    );
  }
}

export async function loadEvidence(result, root, resultPath, includeCode) {
  const code = codeFiles(result);
  const reserved = await reservedFiles(code, root, resultPath);
  const items = [
    ...(await collect(result.evidence, (item, index) =>
      inspect(item, index, root, reserved),
    )),
    ...(includeCode
      ? await collect(code, (item) => inspect(item, 0, root, []))
      : []),
  ];
  checkLimits(items, 0);
  return collect(items, (item) => (item.isText ? readText(item) : item));
}
