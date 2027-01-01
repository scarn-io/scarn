/** The recording folder: what is in it, and when it may be replaced. */
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

export const TOOL = "bug-repro";

const CONTENTS = [
  "video.mp4",
  "transcript.txt",
  "screenshots",
  "frames",
  "work",
  "timeline.json",
];

export async function readTimeline(dir) {
  let timeline;
  try {
    timeline = JSON.parse(await readFile(join(dir, "timeline.json"), "utf8"));
  } catch (error) {
    throw new Error(`${dir} has no readable timeline.json: ${error.message}`);
  }
  if (timeline?.tool !== TOOL) {
    throw new Error(`${dir} is not a ${TOOL} recording`);
  }
  return timeline;
}

/** Clears an earlier recording. Never touches files the recorder didn't write. */
export async function prepareFolder(out) {
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length === 0) return;
  await readTimeline(out).catch(() => {
    throw new Error(
      `${out} is not empty and is not an earlier recording. Choose another --out folder.`,
    );
  });
  for (const name of CONTENTS) {
    await rm(join(out, name), { recursive: true, force: true });
  }
}
