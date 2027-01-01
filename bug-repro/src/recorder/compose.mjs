/**
 * Builds the video from a recording folder. Only reads `timeline.json` and the
 * saved frames, so the look and pacing can change without rerunning the script.
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readTimeline } from "./folder.mjs";
import {
  BAR,
  CANVAS,
  backgroundHtml,
  factsText,
  layoutFor,
  shrinkToFit,
} from "./layout.mjs";
import { interruptible, launchBrowser, missingTool } from "./util.mjs";
import { fullView, viewPath } from "./zoom.mjs";

const FPS = 30;
const LONG_WAIT_MS = 1500;
const POINTER = {
  file: "pointer.png",
  clip: { x: 0, y: 0, width: 28, height: 34 },
  html: `<style>body{margin:0}</style><svg width="28" height="34" viewBox="0 0 28 34"><path d="M3 2l0 24 6-6 4 10 5-2-4-10 9 0z" fill="#fff" stroke="#111" stroke-width="2"/></svg>`,
};
const CLICK = {
  file: "click.png",
  clip: { x: 0, y: 0, width: 56, height: 56 },
  html: `<style>body{margin:0}</style><svg width="56" height="56"><circle cx="28" cy="28" r="23" fill="rgba(227,179,65,.25)" stroke="#e3b341" stroke-width="5"/></svg>`,
};

const readingMs = (text) =>
  1200 + text.split(/\s+/u).filter(Boolean).length * 260;

/** Stretches to skip: slow commands, and times when nothing on screen changed. */
function findCuts(timeline, start, end) {
  const changes = [
    start,
    ...Object.values(timeline.frames).flatMap((frames) =>
      frames.map((f) => f.t),
    ),
    ...timeline.pointer.map((p) => p.t),
    ...timeline.zooms.map((z) => z.t),
    end,
  ]
    .filter((t) => t >= start && t <= end)
    .sort((a, b) => a - b);
  const still = changes.slice(1).map((t, i) => ({ start: changes[i], end: t }));
  const commands = timeline.commands.filter(
    (c) => c.start >= start && c.end <= end,
  );
  return [...still, ...commands]
    .filter((wait) => wait.end - wait.start > LONG_WAIT_MS)
    .map((wait) => ({ from: wait.start + 700, to: wait.end - 500 }));
}

/** Wall-clock time of each video frame. Waits are cut, nothing is reordered. */
function liveTimes(timeline, start, end) {
  const cuts = findCuts(timeline, start, end);
  const times = [start];
  for (let t = start + 1000 / FPS; t < end; t += 1000 / FPS) {
    let cut;
    while ((cut = cuts.find((c) => t >= c.from && t < c.to))) t = cut.to;
    times.push(t);
  }
  return times;
}

/** Each step plays live, then holds its last picture while its facts are read. */
function planSegments(timeline) {
  return timeline.steps.flatMap((step, index) => {
    const end = timeline.steps[index + 1]?.start ?? step.end;
    const live = liveTimes(timeline, step.start, end);
    const holdMs = Math.max(
      1500,
      readingMs(factsText(timeline, step)),
      readingMs(step.note) - (live.length / FPS) * 1000,
    );
    const hold = Array(Math.round((holdMs / 1000) * FPS)).fill(live.at(-1));
    return [
      { index, finished: false, times: live },
      { index, finished: true, times: hold },
    ];
  });
}

async function drawStills(timeline, segments, work, signal) {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: CANVAS });
    for (const { file, clip, html } of [POINTER, CLICK]) {
      await page.setContent(html);
      await page.screenshot({
        path: join(work, file),
        clip,
        omitBackground: true,
      });
    }
    for (const [i, segment] of segments.entries()) {
      signal.throwIfAborted();
      segment.background = `background-${i}.png`;
      await page.setContent(
        backgroundHtml(timeline, segment.index, segment.finished),
      );
      await page.evaluate(shrinkToFit);
      await page.screenshot({ path: join(work, segment.background) });
    }
  } finally {
    await browser.close();
  }
}

function frameAt(frames, time) {
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (frames[mid].t <= time) low = mid;
    else high = mid - 1;
  }
  return frames[low];
}

/** Feeds each input to ffmpeg as file descriptor 3, 4, ... */
async function ffmpeg(args, inputs, signal) {
  const child = spawn("ffmpeg", ["-y", "-loglevel", "error", ...args], {
    stdio: ["ignore", "ignore", "pipe", ...inputs.map(() => "pipe")],
    signal,
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  let failure;
  const closed = new Promise((resolve) => {
    child.once("error", (error) => {
      failure = missingTool("ffmpeg", error);
      if (child.pid === undefined) resolve();
    });
    child.once("close", resolve);
  });
  const feeds = inputs.map((input, i) =>
    pipeline(input, child.stdio[3 + i]).catch((error) => {
      // ffmpeg hangs up once it has enough frames; anything else is a bad read.
      const hungUp = ["EPIPE", "ECONNRESET", "ERR_STREAM_PREMATURE_CLOSE"];
      if (!hungUp.includes(error.code)) failure ??= error;
    }),
  );
  const code = await closed;
  if (child.pid !== undefined) await Promise.all(feeds);
  if (failure) throw failure;
  if (code !== 0) throw new Error(`ffmpeg failed: ${stderr.slice(-2000)}`);
}

/** When something logged at a wall-clock time shows up in a segment, in seconds. */
function segmentTime(times, t) {
  if (t <= times[0]) return 0;
  return (
    Math.max(
      0,
      times.findIndex((time) => time >= t),
    ) / FPS
  );
}

/** What was logged by the end of a segment: the last one before it, and the rest. */
function during(events, times) {
  const before = events.filter((event) => event.t <= times[0]).at(-1);
  const rest = events.filter(
    (event) => event.t > times[0] && event.t <= times.at(-1),
  );
  const inVideo = (event) => ({ ...event, t: segmentTime(times, event.t) });
  return { before: before && inVideo(before), rest: rest.map(inVideo) };
}

function viewDuring(timeline, times) {
  const { before, rest } = during(timeline.zooms, times);
  const view = before?.view ?? fullView(timeline.viewports.app);
  return viewPath([{ t: 0, view }, ...rest]);
}

/** Expressions that move the pointer over the page the way the script did. */
function pointerPath(timeline, times) {
  const { before, rest } = during(timeline.pointer, times);
  const moves = [...(before ? [before] : []), ...rest];
  if (moves.length === 0) return null;
  const axis = (key) =>
    moves.reduce(
      (sum, move, i) =>
        i === 0
          ? move[key].toFixed(1)
          : `${sum}+(${(move[key] - moves[i - 1][key]).toFixed(1)})*gte(t,${move.t.toFixed(3)})`,
      "",
    );
  const clicks = rest
    .filter((move) => move.click)
    .map(({ t }) => `between(t,${t.toFixed(3)},${(t + 0.45).toFixed(3)})`);
  return {
    x: `(${axis("x")})`,
    y: `(${axis("y")})`,
    from: moves[0].t.toFixed(3),
    clicks: clicks.join("+") || "0",
  };
}

async function encodeSegment(dir, work, timeline, segment, file, signal) {
  const { times } = segment;
  const { panes } = layoutFor(
    timeline.steps[segment.index].focus,
    timeline.viewports,
  );
  const names = Object.keys(panes);
  const still = (name) => [
    ...["-loop", "1", "-framerate", String(FPS)],
    ...["-i", join(work, name)],
  ];
  const frames = async function* (name) {
    let last;
    let data;
    for (const time of times) {
      const frame = frameAt(timeline.frames[name], time).file;
      if (frame !== last)
        data = await readFile(join(dir, "frames", name, frame));
      last = frame;
      yield data;
    }
  };

  const inputs = [...still(segment.background)];
  const filters = [];
  let count = 0;
  const overlay = (under, over, options) => {
    const result = `v${(count += 1)}`;
    filters.push(`[${under}][${over}]overlay=${options}[${result}]`);
    return result;
  };
  for (const i of names.keys()) {
    inputs.push("-f", "image2pipe", "-c:v", "mjpeg");
    inputs.push("-framerate", String(FPS), "-i", `pipe:${3 + i}`);
  }

  // The page, its pointer and its close-ups, cut off at the edge of its pane.
  const appPicture = (input, { w, h }) => {
    const { width, height } = timeline.viewports.app;
    const view = viewDuring(timeline, times);
    const scale = `(${w}/${view.width})`;
    filters.push(
      `color=c=black:s=${w}x${h}:r=${FPS}[pane]`,
      `[${input}]scale=w='${width}*${scale}':h='${height}*${scale}':eval=frame:flags=lanczos,setsar=1[page]`,
    );
    const at = (x, y) => `x='${x}':y='${y}'`;
    const inPane = (x, y) => [
      `(${x}-${view.x})*${scale}`,
      `(${y}-${view.y})*${scale}`,
    ];
    let picture = overlay("pane", "page", at(...inPane("0", "0")));
    const pointer = pointerPath(timeline, times);
    if (!pointer) return picture;
    const next = 1 + names.length;
    inputs.push(...still(CLICK.file), ...still(POINTER.file));
    const [x, y] = inPane(pointer.x, pointer.y);
    picture = overlay(
      picture,
      `${next}:v`,
      `${at(`${x}-28`, `${y}-28`)}:enable='${pointer.clicks}'`,
    );
    return overlay(
      picture,
      `${next + 1}:v`,
      `${at(`${x}-3`, `${y}-2`)}:enable='gte(t,${pointer.from})'`,
    );
  };

  let top = "0:v";
  for (const [i, name] of names.entries()) {
    const { x, y, w, h } = panes[name];
    let picture = name;
    if (name === "app") picture = appPicture(`${1 + i}:v`, panes.app);
    else
      filters.push(
        `[${1 + i}:v]scale=${w}:${h}:flags=lanczos,setsar=1[${name}]`,
      );
    top = overlay(top, picture, `${x}:${y + BAR}`);
  }
  await ffmpeg(
    [
      ...inputs,
      ...["-filter_complex", filters.join(";"), "-map", `[${top}]`],
      ...["-frames:v", String(times.length), "-r", String(FPS)],
      ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"],
      ...["-pix_fmt", "yuv420p", join(work, file)],
    ],
    names.map((name) => Readable.from(frames(name), { objectMode: false })),
    signal,
  );
}

async function build(dir, signal) {
  const timeline = await readTimeline(dir);
  if (timeline.steps.length === 0) {
    throw new Error("Nothing was filmed: no step was reached");
  }
  const out = join(dir, "video.mp4");
  const work = join(dir, "work");
  await rm(work, { recursive: true, force: true });
  await mkdir(work);
  try {
    const segments = planSegments(timeline);
    await drawStills(timeline, segments, work, signal);
    for (const [i, segment] of segments.entries()) {
      await encodeSegment(dir, work, timeline, segment, `${i}.mp4`, signal);
    }
    const list = join(work, "segments.txt");
    const video = join(work, "video.mp4");
    await writeFile(list, segments.map((_, i) => `file '${i}.mp4'`).join("\n"));
    await ffmpeg(
      [
        "-f",
        "concat",
        "-i",
        list,
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        video,
      ],
      [],
      signal,
    );
    await rename(video, out);
    const wallTimes = segments.flatMap((segment) => segment.times);
    return { out, seconds: wallTimes.length / FPS, wallTimes };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export function compose(dir, signal) {
  return signal
    ? build(dir, signal)
    : interruptible((ownSignal) => build(dir, ownSignal));
}
