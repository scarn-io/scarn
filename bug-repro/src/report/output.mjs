import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { isInside } from "./evidence.mjs";
import { GENERATOR } from "./page.mjs";

const MEDIA_FILE =
  /^(?:video|screenshot|transcript|log|script|test|test-output)-\d+\.[a-z0-9]+$/u;

async function visibleEntries(folder) {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries.filter((entry) => entry.name !== ".DS_Store");
}

async function isEarlierReport(folder, entries) {
  const expected = entries.every((entry) =>
    entry.name === "media"
      ? entry.isDirectory()
      : entry.name === "index.html" && entry.isFile(),
  );
  if (!expected || !entries.some((entry) => entry.name === "index.html")) {
    return false;
  }
  if (
    !(await readFile(join(folder, "index.html"), "utf8")).includes(GENERATOR)
  ) {
    return false;
  }
  if (!entries.some((entry) => entry.name === "media")) return true;
  const media = await visibleEntries(join(folder, "media"));
  return media.every((entry) => entry.isFile() && MEDIA_FILE.test(entry.name));
}

/** Returns the real output path, or throws if writing there would lose files. */
export async function checkOutput(outDir, inputs) {
  const requested = resolve(outDir);
  let out;
  try {
    out = await realpath(requested);
  } catch (error) {
    if (error.code === "ENOENT") return requested;
    throw error;
  }
  if (!(await stat(out)).isDirectory()) {
    throw new Error(`${outDir} is a file. Choose a folder for the report.`);
  }
  if (inputs.some((input) => isInside(out, input))) {
    throw new Error(
      `${outDir} holds the result or its evidence. Choose another folder for the report.`,
    );
  }
  const entries = await visibleEntries(out);
  if (entries.length > 0 && !(await isEarlierReport(out, entries))) {
    throw new Error(
      `${outDir} has files that aren't from an earlier report. Choose an empty or new folder.`,
    );
  }
  return out;
}

/** Builds the report beside `out`, then swaps it in, so a failure changes nothing. */
export async function writeOutput(out, html, evidence) {
  await mkdir(dirname(out), { recursive: true });
  const staging = await mkdtemp(join(dirname(out), `.${basename(out)}-`));
  try {
    const next = join(staging, "next");
    await mkdir(next);
    if (evidence.length > 0) await mkdir(join(next, "media"));
    for (const item of evidence) {
      const target = join(next, "media", item.file);
      if (item.bytes) await writeFile(target, item.bytes);
      else await copyFile(item.source, target);
      await chmod(target, 0o644);
    }
    await writeFile(join(next, "index.html"), html);
    await swap(next, out, join(staging, "previous"));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function swap(next, out, previous) {
  let replaced = true;
  try {
    await rename(out, previous);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    replaced = false;
  }
  try {
    await rename(next, out);
  } catch (error) {
    if (replaced) await rename(previous, out);
    throw error;
  }
}
