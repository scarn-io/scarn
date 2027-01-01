/* global window */
/** A real shell in ttyd, shown on its own page and driven by typing into it. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { watchShell } from "./shell-page.mjs";
import { missingTool, until } from "./util.mjs";

export const TERMINAL_VIEWPORT = { width: 1280, height: 720 };

const RC = String.raw`PS1='$ '
PS0='\e]7777;start\a'
PROMPT_COMMAND='printf "\e]7777;%s\a" "$?"'
unset HISTFILE
set +H
`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Registers its cleanup with `onClose` as it goes, in case it is interrupted. */
async function startTtyd({ cwd, env = {} }, { signal, onClose }) {
  const folder = await stat(cwd).catch(() => null);
  if (!folder?.isDirectory()) throw new Error(`No such terminal cwd: ${cwd}`);

  const temp = await mkdtemp(join(tmpdir(), "bug-repro-"));
  onClose(() => rm(temp, { recursive: true, force: true }));
  const rcFile = join(temp, "bashrc");
  await writeFile(rcFile, RC);

  const port = await freePort();
  const username = "recorder";
  const password = randomBytes(24).toString("hex");
  const settings = [
    // ttyd's default renderer records as a blank picture.
    "rendererType=dom",
    "fontSize=19",
    "scrollback=50000",
    "cursorBlink=false",
    "disableLeaveAlert=true",
    "disableResizeOverlay=true",
    'theme={"background":"#0d1117"}',
  ].flatMap((setting) => ["-t", setting]);

  signal.throwIfAborted();
  const ttyd = spawn(
    "ttyd",
    [
      ...["-p", String(port), "-i", "127.0.0.1", "-W", "-O", "-m", "1"],
      ...["-c", `${username}:${password}`, "-w", cwd, ...settings],
      // Without `--`, ttyd reads bash's options as its own and crashes.
      ...["--", "bash", "--noprofile", "--rcfile", rcFile, "-i"],
    ],
    { env: { ...process.env, ...env }, stdio: "ignore" },
  );
  let ended = null;
  const exited = new Promise((resolve) => {
    ttyd.once("error", (error) =>
      resolve((ended = missingTool("ttyd", error))),
    );
    ttyd.once("exit", (code, by) =>
      resolve((ended = new Error(`ttyd stopped (${by ?? `exit ${code}`})`))),
    );
  });
  onClose(async () => {
    ttyd.kill();
    const forced = setTimeout(() => ttyd.kill("SIGKILL"), 2000);
    await exited;
    clearTimeout(forced);
  });

  const url = `http://127.0.0.1:${port}/`;
  const status = await until(async () => {
    if (ended) throw ended;
    return fetch(url).then(
      (response) => response.status,
      () => null,
    );
  }, "ttyd to start");
  if (status !== 401) {
    throw new Error(`ttyd let a request in without a password: HTTP ${status}`);
  }
  return { url, httpCredentials: { username, password } };
}

export async function terminalPane(browser, options, timeline, lifetime) {
  const { url, httpCredentials } = await startTtyd(options, lifetime);
  const context = await browser.newContext({
    viewport: TERMINAL_VIEWPORT,
    httpCredentials,
  });
  const page = await context.newPage();
  let connection;
  page.on("websocket", (socket) => (connection = socket));
  await page.goto(url);
  await until(
    () =>
      page.evaluate(() =>
        window.term?.buffer.active
          .getLine(0)
          ?.translateToString()
          .startsWith("$ "),
      ),
    "the shell prompt",
  );
  await page.evaluate(watchShell);
  await page.locator(".xterm-helper-textarea").focus();

  const exitCodeNow = () => page.evaluate(() => window.recorderShell.exitCode);
  let stuckOn = null;

  async function finish(command, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const exitCode = await exitCodeNow();
      if (exitCode !== null) return exitCode;
      if (connection.isClosed()) {
        stuckOn = command;
        throw new Error(`The shell ended while running: ${command}`);
      }
      await delay(25);
    }
    return null;
  }

  return {
    page,
    async run(command, { clear = false, timeoutMs = 60_000 } = {}) {
      if (!command.trim() || /[\r\n]/u.test(command)) {
        throw new Error(
          "terminal.run needs one line. Join commands with && or ;",
        );
      }
      if (stuckOn) throw new Error(`The shell is still stuck on: ${stuckOn}`);
      // Cleared from outside the shell, so no `clear` shows up in the video.
      if (clear) await page.evaluate(() => window.term.clear());
      const before = await page.screenshot();
      await page.keyboard.type(command, { delay: 18 });
      await delay(250);
      // Checked on the typed command, not its output: a silent command prints
      // nothing, and `clear` can bring back the very same picture.
      if (before.equals(await page.screenshot())) {
        throw new Error(
          `The terminal picture did not change on typing: ${command}`,
        );
      }

      await page.evaluate(() => window.recorderShell.begin());
      const start = Date.now();
      await page.keyboard.press("Enter");
      const entry = { start, end: null, command, exitCode: null, output: "" };
      timeline.commands.push(entry);
      try {
        entry.exitCode = await finish(command, timeoutMs);
      } finally {
        entry.output = await page
          .evaluate(() => {
            const shell = window.recorderShell;
            return shell.exitCode === null ? shell.read() : shell.output;
          })
          .catch(() => "");
        await delay(150);
        entry.end = Date.now();
      }
      if (entry.exitCode === null) {
        await page.keyboard.press("Control+C");
        if ((await finish(command, 3000)) === null) stuckOn = command;
        throw new Error(`Timed out after ${timeoutMs} ms: ${command}`);
      }
      return { exitCode: entry.exitCode, output: entry.output };
    },
  };
}

export const transcript = (commands) =>
  commands
    .map(({ command, output, exitCode }) =>
      [
        `$ ${command}`,
        ...(output ? [output] : []),
        exitCode === null ? "[did not finish]" : `[exit ${exitCode}]`,
      ].join("\n"),
    )
    .join("\n\n") + "\n";
