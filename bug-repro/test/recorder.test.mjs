import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const CLI = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const fixture = (name) =>
  fileURLToPath(new URL(`fixtures/recorder/${name}.mjs`, import.meta.url));
const has = (tool, ...args) => spawnSync(tool, args).status === 0;

const missing = [
  !existsSync(chromium.executablePath()) && "Playwright's Chromium",
  !has("ffmpeg", "-version") && "ffmpeg",
].filter(Boolean);
const noTtyd = !has("ttyd", "--version") && "ttyd";
const needs = (...tools) => {
  const absent = [...missing, ...tools.filter(Boolean)];
  return {
    skip: absent.length > 0 && `not installed: ${absent.join(", ")}`,
    timeout: 120_000,
  };
};
const APP = needs();
const TERMINAL = needs(noTtyd);

const root = mkdtempSync(join(tmpdir(), "recorder-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
let count = 0;
const newFolder = () => join(root, `out ${(count += 1)}`);

/** Runs the CLI with its own temp folder, so leftovers are easy to see. */
function start(args, env = {}) {
  const temp = mkdtempSync(join(root, "tmp-"));
  const child = spawn(process.execPath, [CLI, ...args], {
    env: { ...process.env, TMPDIR: temp, ...env },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const done = new Promise((resolve) =>
    child.on("close", (code) => resolve({ code, stdout, stderr, temp })),
  );
  return { child, done };
}
const cli = (args, env) => start(args, env).done;

const timelineOf = (out) =>
  JSON.parse(readFileSync(join(out, "timeline.json"), "utf8"));
const leftovers = (temp) =>
  readdirSync(temp).filter((name) => name.startsWith("bug-repro-"));

function assertVideo(out) {
  const probe = execFileSync("ffprobe", [
    ...[
      "-v",
      "error",
      "-select_streams",
      "v",
      "-show_entries",
      "stream=codec_name,width,height",
    ],
    ...["-of", "csv=p=0", join(out, "video.mp4")],
  ]);
  assert.equal(probe.toString().trim(), "h264,1920,1080");
  assert.equal(existsSync(join(out, "work")), false);
}

test("app only: bug present exits 0", APP, async () => {
  const out = newFolder();
  const { code, stdout, stderr } = await cli([
    "record",
    fixture("app-only"),
    "--out",
    out,
  ]);
  assert.equal(code, 0, stderr);
  assertVideo(out);
  assert.deepEqual(readdirSync(join(out, "frames")), ["app"]);
  assert.ok(existsSync(join(out, "screenshots/total.png")));
  assert.equal(existsSync(join(out, "transcript.txt")), false);
  assert.match(stdout, /✗ The total is \$80/u);
  assert.match(stdout, /Verdict: the bug is present/u);
});

test(
  "terminal only: awkward commands are read correctly",
  TERMINAL,
  async () => {
    const out = newFolder();
    const { code, stderr, temp } = await cli([
      "record",
      fixture("terminal-only"),
      "--out",
      out,
    ]);
    assert.equal(code, 0, stderr);
    assertVideo(out);
    assert.deepEqual(readdirSync(join(out, "frames")), ["terminal"]);
    assert.deepEqual(leftovers(temp), []);
    assert.match(
      readFileSync(join(out, "transcript.txt"), "utf8"),
      /^\$ true\n\[exit 0\]\n\n\$ \(exit 3\)\n\[exit 3\]\n/u,
    );
    assert.doesNotMatch(
      readFileSync(join(out, "timeline.json"), "utf8"),
      /hunter2/u,
    );
  },
);

test(
  "both panes: bug absent exits 1, even with a server left running",
  TERMINAL,
  async () => {
    const out = newFolder();
    const { code, stdout, stderr } = await cli([
      "record",
      fixture("split"),
      "--out",
      out,
    ]);
    assert.equal(code, 1, stderr);
    assertVideo(out);
    assert.match(stdout, /Verdict: the bug is not present/u);

    const before = timelineOf(out);
    rmSync(join(out, "video.mp4"));
    assert.equal((await cli(["compose", out])).code, 0);
    assertVideo(out);
    assert.deepEqual(timelineOf(out), before);
  },
);

for (const [how, message] of [
  ["throw", /broken on purpose/u],
  ["no-verdict", /never called verdict/u],
  ["two-verdicts", /verdict was called more than once/u],
  ["no-await", /Step "two" was not awaited/u],
  ["screenshot", /Bad screenshot name/u],
]) {
  test(
    `a script broken by ${how} exits 2 and still makes a video`,
    APP,
    async () => {
      const out = newFolder();
      const { code, stderr } = await cli(
        ["record", fixture("broken"), "--out", out],
        { BROKEN_BY: how },
      );
      assert.equal(code, 2);
      assert.match(stderr, message);
      assertVideo(out);
      assert.deepEqual(readdirSync(join(out, "screenshots")), ["error.png"]);
    },
  );
}

test(
  "a command that times out exits 2 and leaves nothing behind",
  TERMINAL,
  async () => {
    const out = newFolder();
    const { code, stderr, temp } = await cli(
      ["record", fixture("broken"), "--out", out],
      { BROKEN_BY: "timeout" },
    );
    assert.equal(code, 2);
    assert.match(stderr, /Timed out after 1000 ms: sleep 60/u);
    assert.match(
      readFileSync(join(out, "transcript.txt"), "utf8"),
      /\$ sleep 60\n\[did not finish\]/u,
    );
    assertVideo(out);
    assert.deepEqual(leftovers(temp), []);
  },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(`${signal} exits 2 and saves the timeline`, APP, async () => {
    const out = newFolder();
    const { child, done } = start(["record", fixture("broken"), "--out", out], {
      BROKEN_BY: "hang",
    });
    const poll = setInterval(() => {
      if (existsSync(join(out, "frames/app/000000.jpg"))) {
        clearInterval(poll);
        setTimeout(() => child.kill(signal), 1000);
      }
    }, 50);
    const { code, stdout, stderr } = await done;
    assert.match(stdout, /Stopped: two/u);
    clearInterval(poll);
    assert.equal(code, 2);
    assert.match(stderr, new RegExp(`Interrupted by ${signal}`, "u"));
    assert.equal(timelineOf(out).steps.length, 2);
  });
}

test("a failed compose is not reported as success", APP, async () => {
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "ffmpeg"), "#!/bin/sh\necho no disk >&2\nexit 1\n", {
    mode: 0o755,
  });
  const out = newFolder();
  const { code, stderr } = await cli(
    ["record", fixture("app-only"), "--out", out],
    {
      PATH: `${bin}:${process.env.PATH}`,
    },
  );
  assert.equal(code, 2);
  assert.match(stderr, /No video: ffmpeg failed: no disk/u);
  assert.equal(existsSync(join(out, "video.mp4")), false);
});

test(
  "an unrelated folder is refused; an earlier recording is replaced",
  APP,
  async () => {
    const out = newFolder();
    mkdirSync(out);
    writeFileSync(join(out, "notes.md"), "keep me");
    const refused = await cli(["record", fixture("app-only"), "--out", out]);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /not an earlier recording/u);
    assert.deepEqual(readdirSync(out), ["notes.md"]);

    const again = newFolder();
    const spaced = join(root, "my script.mjs");
    copyFileSync(fixture("app-only"), spaced);
    assert.equal((await cli(["record", spaced, "--out", again])).code, 0);
    writeFileSync(join(again, "notes.md"), "keep me");
    assert.equal((await cli(["record", spaced, "--out", again])).code, 0);
    assert.equal(readFileSync(join(again, "notes.md"), "utf8"), "keep me");
  },
);

test("a bad script is explained", async () => {
  const path = join(root, "bad.mjs");
  writeFileSync(
    path,
    "export const recording = { title: 'x', plan: [{ key: 'a', label: 'A' }] };",
  );
  const { code, stderr } = await cli(["record", path, "--out", newFolder()]);
  assert.equal(code, 2);
  assert.match(stderr, /Needs app, terminal or both|Must be a function/u);
});

test("doctor names what is missing", async () => {
  const { code, stderr } = await cli(["doctor"], { PATH: "/nonexistent" });
  assert.notEqual(code, 0);
  assert.match(stderr, /ffmpeg: not found\. To fix: /u);
  assert.match(stderr, /ttyd: not found\. To fix: /u);
});
