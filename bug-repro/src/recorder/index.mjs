/** `bug-repro record`: runs a recording script and leaves the evidence in a folder. */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { compose } from "./compose.mjs";
import { TOOL, prepareFolder } from "./folder.mjs";
import { record } from "./record.mjs";
import { transcript } from "./terminal.mjs";
import { abortable, firstLine, interruptible } from "./util.mjs";

const size = z.number().int().min(100).max(4000);
const isFunction = z.custom(
  (value) => typeof value === "function",
  "Must be a function",
);

const scriptSchema = z.object({
  recording: z
    .strictObject({
      title: z.string().min(1),
      plan: z
        .array(
          z.strictObject({ key: z.string().min(1), label: z.string().min(1) }),
        )
        .min(1)
        .refine(
          (plan) => new Set(plan.map((item) => item.key)).size === plan.length,
          "Every key must be different",
        ),
      app: z
        .strictObject({
          prepare: isFunction,
          viewport: z.strictObject({ width: size, height: size }).optional(),
        })
        .optional(),
      terminal: z
        .strictObject({
          cwd: z.string().min(1),
          env: z.record(z.string(), z.string()).optional(),
        })
        .optional(),
    })
    .refine(
      (recording) => recording.app || recording.terminal,
      "Needs app, terminal or both",
    ),
  default: isFunction,
});

async function loadScript(path) {
  const module = await import(pathToFileURL(path).href);
  const parsed = scriptSchema.safeParse({ ...module });
  if (!parsed.success) {
    throw new Error(
      `${path} is not a valid recording script:\n${z.prettifyError(parsed.error)}`,
    );
  }
  // The script's own objects, so `prepare` keeps its `this`.
  return { recording: module.recording, run: module.default };
}

function printResult(timeline, out, video) {
  for (const step of timeline.steps) {
    console.log(`${step.error ? "Stopped" : "Done"}: ${step.key}`);
    for (const { text, ok } of step.checks)
      console.log(`  ${ok ? "✓" : "✗"} ${text}`);
  }
  if (video) console.log(`Video: ${video.out} (${video.seconds.toFixed(1)}s)`);
  for (const [label, name] of [
    ["Transcript", "transcript.txt"],
    ["Screenshots", "screenshots"],
    ["Timeline", "timeline.json"],
  ]) {
    if (existsSync(join(out, name)))
      console.log(`${label}: ${join(out, name)}`);
  }
  if (timeline.verdict) {
    const { present, text } = timeline.verdict;
    console.log(
      present
        ? `Verdict: the bug is present. ${text}`
        : `Verdict: the bug is not present. Checked for: ${text}`,
    );
  }
}

export async function recordScript(scriptPath, outDir) {
  const out = resolve(outDir);
  const code = await interruptible(async (signal) => {
    await prepareFolder(out);
    const timeline = {
      tool: TOOL,
      version: 1,
      title: "",
      plan: [],
      viewports: {},
      steps: [],
      verdict: null,
      error: "The recording did not finish",
      commands: [],
      pointer: [],
      zooms: [],
      frames: {},
    };
    // Marks the folder as ours, so a run that is killed can be repeated.
    await writeFile(join(out, "timeline.json"), JSON.stringify(timeline));

    const script = await abortable(loadScript(resolve(scriptPath)), signal);
    timeline.title = script.recording.title;
    timeline.plan = script.recording.plan;
    await record(script, out, timeline, signal);
    if (script.recording.terminal) {
      await writeFile(
        join(out, "transcript.txt"),
        transcript(timeline.commands),
      );
    }

    let video;
    let videoError;
    if (!signal.aborted) {
      try {
        video = await compose(out, signal);
      } catch (error) {
        videoError = error;
      }
    }
    printResult(timeline, out, video);
    if (signal.aborted) {
      console.error(signal.reason.message);
      return 2;
    }
    if (timeline.error) console.error(`The script broke: ${timeline.error}`);
    if (videoError) console.error(`No video: ${firstLine(videoError)}`);
    if (timeline.error || videoError) return 2;
    return timeline.verdict.present ? 0 : 1;
  });
  // A script that left a server or timer running must not keep the command open.
  setTimeout(() => process.exit(code), 1000).unref();
  return code;
}
