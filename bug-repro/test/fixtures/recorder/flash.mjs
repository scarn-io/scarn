/* global document, requestAnimationFrame */
/** Each pane changes colour and logs the wall-clock time itself. */
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const { MARKS_FILE } = process.env;

export const recording = {
  title: "Timing test",
  plan: [{ key: "flash", label: "Flash both panes" }],
  app: {
    prepare: (page) =>
      page.setContent("<body style='margin:0;background:#000'>"),
  },
  terminal: { cwd: "/tmp" },
};

export default async function run({ app, terminal, step, verdict }) {
  const marks = [];
  await step(
    "flash",
    { focus: "split", note: "Both panes change colour at logged times." },
    async () => {
      for (let i = 0; i < 8; i += 1) {
        const on = i % 2 === 0;
        const t = await app.page.evaluate(
          (color) =>
            new Promise((resolve) =>
              requestAnimationFrame(() => {
                document.body.style.background = color;
                resolve(Date.now());
              }),
            ),
          on ? "#fff" : "#000",
        );
        marks.push({ pane: "app", on, t });
        await terminal.run(
          `t=$EPOCHREALTIME; printf '\\e[${on ? 107 : 40}m\\e[2J\\e[H'; echo $t > '${MARKS_FILE}.t'`,
        );
        const seconds = Number(await readFile(`${MARKS_FILE}.t`, "utf8"));
        marks.push({ pane: "terminal", on, t: seconds * 1000 });
        await delay(((137 * (i + 1)) % 400) + 300);
      }
      verdict("Timing was measured", true);
    },
  );
  await writeFile(MARKS_FILE, JSON.stringify(marks));
}
