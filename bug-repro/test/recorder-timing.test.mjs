/** Finds each logged colour change in the video's pixels and measures how late it is. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { compose } from "../src/recorder/compose.mjs";
import { BAR, layoutFor } from "../src/recorder/layout.mjs";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const absent = [
  !existsSync(chromium.executablePath()) && "Playwright's Chromium",
  spawnSync("ffmpeg", ["-version"]).status !== 0 && "ffmpeg",
  spawnSync("ttyd", ["--version"]).status !== 0 && "ttyd",
].filter(Boolean);

test(
  "both panes stay in sync with the clock",
  {
    skip: absent.length > 0 && `not installed: ${absent.join(", ")}`,
    timeout: 120_000,
  },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "recorder-timing-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const out = join(root, "out");
    const marksFile = join(root, "marks.json");
    const run = spawnSync(
      process.execPath,
      [
        path("../src/cli.mjs"),
        "record",
        path("fixtures/recorder/flash.mjs"),
        "--out",
        out,
      ],
      { env: { ...process.env, MARKS_FILE: marksFile }, encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);

    const video = await compose(out);
    const { viewports } = JSON.parse(
      readFileSync(join(out, "timeline.json"), "utf8"),
    );
    const { panes } = layoutFor("split", viewports);
    const brightness = ({ x, y, w, h }) =>
      execFileSync("ffmpeg", [
        ...["-loglevel", "error", "-i", video.out, "-vf"],
        `crop=${w - 200}:${h - 200}:${x + 100}:${y + BAR + 150},scale=1:1:flags=area,format=gray`,
        ...["-f", "rawvideo", "-"],
      ]);
    const levels = {
      app: brightness(panes.app),
      terminal: brightness(panes.terminal),
    };
    assert.equal(levels.app.length, video.wallTimes.length);

    const late = { app: [], terminal: [] };
    for (const mark of JSON.parse(readFileSync(marksFile, "utf8"))) {
      const lit = (i) => levels[mark.pane][i] > 128;
      const expected = video.wallTimes.findIndex((time) => time >= mark.t);
      let seen = Math.max(1, expected - 15);
      while (
        seen < expected + 30 &&
        !(lit(seen) === mark.on && lit(seen - 1) !== mark.on)
      )
        seen += 1;
      late[mark.pane].push(Math.round(video.wallTimes[seen] - mark.t));
    }
    for (const [pane, values] of Object.entries(late)) {
      t.diagnostic(`${pane}: ${values.join(", ")} ms`);
      for (const value of values)
        assert.ok(value > -40 && value < 200, `${pane} is off by ${value} ms`);
    }
  },
);
