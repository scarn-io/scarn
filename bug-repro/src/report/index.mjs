/** Turns a `result.json` and its evidence into a report that is safe to publish. */
import { readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { resultSchema } from "../result.mjs";
import { checkLimits, loadEvidence } from "./evidence.mjs";
import { checkOutput, writeOutput } from "./output.mjs";
import { renderPage } from "./page.mjs";
import { findPersonalData, findSecrets } from "./scan.mjs";

const MAX_LISTED = 10;

function bullets(items) {
  return items.map((item) => `  - ${item}`).join("\n");
}

function fieldName(path) {
  return path.reduce(
    (name, key) =>
      typeof key === "number"
        ? `${name}[${key}]`
        : name
          ? `${name}.${String(key)}`
          : String(key),
    "",
  );
}

async function readResult(path) {
  let source;
  try {
    source = await readFile(path, "utf8");
  } catch (error) {
    throw new Error(`Can't read ${path} (${error.code})`);
  }
  let json;
  try {
    json = JSON.parse(source);
  } catch {
    // The parser's own message quotes the file, which may hold a secret.
    throw new Error(`${path} isn't valid JSON`);
  }
  const parsed = resultSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map(
    (issue) => `${fieldName(issue.path) || "result"}: ${issue.message}`,
  );
  throw new Error(
    `${basename(path)} doesn't match the format:\n${bullets(problems)}`,
  );
}

function publishedFields(result) {
  const list = (name) =>
    result[name].map((text, index) => ({ name: `${name}[${index}]`, text }));
  return [
    ...[
      "title",
      "issueUrl",
      "tested",
      "summary",
      "expected",
      "actual",
      "workaround",
    ].map((name) => ({
      name,
      text: result[name] ?? "",
    })),
    ...list("steps"),
    ...result.environment.map(({ name, value }, index) => ({
      name: `environment[${index}]`,
      text: `${name}=${value}`,
    })),
    ...result.evidence.map(({ caption }, index) => ({
      name: `evidence[${index}].caption`,
      text: caption,
    })),
    ...(result.cause
      ? [
          { name: "cause.summary", text: result.cause.summary },
          ...result.cause.locations.map((text, index) => ({
            name: `cause.locations[${index}]`,
            text,
          })),
        ]
      : []),
    ...(result.test
      ? [
          { name: "test.command", text: result.test.command },
          { name: "test.covers", text: result.test.covers },
        ]
      : []),
    ...list("related"),
    ...list("missingDetails"),
    ...list("limitations"),
  ];
}

function locate(sources, find) {
  return sources.flatMap(({ name, text }) =>
    find(text).map(({ line, kind }) => `${name}, line ${line}: ${kind}`),
  );
}

function shorten(found) {
  if (found.length <= MAX_LISTED) return found;
  return [
    ...found.slice(0, MAX_LISTED),
    `and ${found.length - MAX_LISTED} more`,
  ];
}

const CODE_FIELDS = ["cause", "script", "test"];

export async function buildReport(
  resultPath,
  outDir,
  { includeCode = false } = {},
) {
  const path = resolve(resultPath);
  const complete = await readResult(path);
  const result = includeCode
    ? complete
    : { ...complete, cause: null, script: null, test: null };
  const root = await realpath(dirname(path));
  const evidence = await loadEvidence(complete, root, path, includeCode);

  const sources = [
    ...publishedFields(result),
    ...evidence
      .filter((item) => item.text !== undefined)
      .map((item) => ({ name: item.path, text: item.text })),
  ];
  const secrets = locate(sources, findSecrets);
  if (secrets.length > 0) {
    throw new Error(
      `Nothing was published: this looks like it contains secrets.\n${bullets(shorten(secrets))}\nRemove them, and revoke any that are real.`,
    );
  }

  const html = renderPage(result, evidence);
  checkLimits(evidence, Buffer.byteLength(html));
  const out = await checkOutput(outDir, [
    await realpath(path),
    ...evidence.map((item) => item.source),
  ]);
  await writeOutput(out, html, evidence);

  const leftOut = CODE_FIELDS.filter(
    (name) => complete[name] !== null && result[name] === null,
  );
  if (leftOut.length > 0) {
    console.warn(
      `Left out of the report: ${leftOut.join(", ")}. Use --include-code if the code is public.`,
    );
  }
  const personal = locate(sources, findPersonalData);
  if (personal.length > 0) {
    console.warn(
      `Warning: check these before you share the report.\n${bullets(shorten(personal))}`,
    );
  }
  if (evidence.some((item) => item.text === undefined)) {
    console.warn(
      "Images and video are NOT scanned. Look through them for secrets and personal data before you share the report.",
    );
  }
  return { entry: join(out, "index.html") };
}
