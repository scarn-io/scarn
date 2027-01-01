/**
 * Films the app and a terminal as separate, top-level pages and logs what
 * happened when. Writes frames plus `timeline.json`; `compose.mjs` turns those
 * into a video. All times are wall-clock milliseconds, shared by every pane.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { appPane } from "./app.mjs";
import { capture } from "./capture.mjs";
import { TERMINAL_VIEWPORT, terminalPane } from "./terminal.mjs";
import { fullView } from "./zoom.mjs";
import { abortable, firstLine, launchBrowser } from "./util.mjs";

const APP_VIEWPORT = { width: 1280, height: 720 };
// Close-ups stay sharp because the page is painted at twice its size.
const APP_SCALE = 2;

function helpers(timeline, onlyPane) {
  let current = null;

  async function step(key, { focus = onlyPane, note = "" } = {}, fn) {
    if (!timeline.plan.some((item) => item.key === key)) {
      throw new Error(`Step "${key}" is not in the plan`);
    }
    if (timeline.steps.some((entry) => entry.key === key)) {
      throw new Error(`Step "${key}" ran twice`);
    }
    if (current) {
      throw new Error(`Step "${key}" began before "${current}" ended`);
    }
    if (!["app", "terminal", "split"].includes(focus)) {
      throw new Error(`Step "${key}" needs focus "app", "terminal" or "split"`);
    }
    current = key;
    if (timeline.zooms.length > 0) {
      const view = fullView(timeline.viewports.app);
      timeline.zooms.push({ t: Date.now(), view });
    }
    const entry = {
      key,
      focus: onlyPane ?? focus,
      note,
      start: Date.now(),
      end: null,
      checks: [],
      error: null,
    };
    timeline.steps.push(entry);
    try {
      await fn((text, ok) => {
        entry.checks.push({ text, ok: Boolean(ok) });
      });
      await delay(250);
    } catch (error) {
      entry.error = firstLine(error);
      throw error;
    } finally {
      entry.end = Date.now();
      current = null;
    }
  }

  let verdictError = null;
  function verdict(text, present) {
    if (timeline.verdict) {
      verdictError = new Error("verdict was called more than once");
    } else if (typeof present !== "boolean") {
      verdictError = new Error(
        "verdict needs true or false as its second value",
      );
    }
    if (verdictError) throw verdictError;
    timeline.verdict = { text, present, step: timeline.steps.at(-1)?.key };
  }

  return {
    step,
    verdict,
    // Rethrown at the end, in case the script swallowed it.
    checkFinished() {
      if (current) throw new Error(`Step "${current}" was not awaited`);
      if (verdictError) throw verdictError;
      if (!timeline.verdict) throw new Error("The script never called verdict");
    },
  };
}

/** Never throws for a broken script: the reason is in `timeline.error`. */
export async function record({ recording, run }, out, timeline, signal) {
  const { app, terminal } = recording;
  const screenshots = join(out, "screenshots");
  if (app) await mkdir(screenshots, { recursive: true });
  const viewports = {
    ...(app && { app: app.viewport ?? APP_VIEWPORT }),
    ...(terminal && { terminal: TERMINAL_VIEWPORT }),
  };
  Object.assign(timeline, { viewports, error: null });

  const closers = [];
  const captures = {};
  let page;

  async function film(browser) {
    const panes = {};
    if (app) {
      const context = await browser.newContext({
        viewport: viewports.app,
        deviceScaleFactor: APP_SCALE,
      });
      page = await context.newPage();
      await app.prepare(page);
      panes.app = appPane(page, timeline, screenshots);
    }
    if (terminal) {
      panes.terminal = await terminalPane(browser, terminal, timeline, {
        signal,
        onClose: (close) => closers.push(close),
      });
    }
    for (const [name, pane] of Object.entries(panes)) {
      const dir = join(out, "frames", name);
      captures[name] = await capture(
        pane.page,
        dir,
        viewports[name],
        name === "app" ? APP_SCALE : 1,
      );
    }
    const onlyPane = app && terminal ? undefined : Object.keys(panes)[0];
    const { step, verdict, checkFinished } = helpers(timeline, onlyPane);
    await run({
      app: panes.app,
      terminal: panes.terminal && { run: panes.terminal.run },
      step,
      verdict,
    });
    checkFinished();
  }

  const fail = (error) => {
    timeline.error ??= String(error?.stack ?? error);
  };

  let browser;
  try {
    // The context's own scale factor changes screenshots but not filmed frames.
    browser = await launchBrowser([`--force-device-scale-factor=${APP_SCALE}`]);
    await abortable(film(browser), signal);
  } catch (error) {
    fail(error);
    await page
      ?.screenshot({ path: join(screenshots, "error.png"), timeout: 5000 })
      .catch(() => {});
  }
  for (const step of timeline.steps.filter((entry) => entry.end === null)) {
    step.end = Date.now();
    step.error = timeline.error.split("\n")[0];
  }
  for (const pane of Object.values(captures)) await pane.stop().catch(fail);
  for (const close of closers.reverse()) await close().catch(fail);
  await browser?.close().catch(fail);
  timeline.frames = Object.fromEntries(
    Object.entries(captures).map(([name, pane]) => [name, pane.frames]),
  );
  await writeFile(
    join(out, "timeline.json"),
    JSON.stringify(timeline, null, 1),
  );
}
