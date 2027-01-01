/* global document, getComputedStyle */
/** Where everything goes in the video, and the still picture behind the panes. */
export const CANVAS = { width: 1920, height: 1080 };
export const BAR = 34;

const LARGE = { x: 20, y: 20, w: 1440, h: 810 };
const SMALL = { x: 20, y: 880, w: 260, h: 146 };
const BESIDE_SMALL = { x: 304, y: 880, w: 1156, h: 180 };
const SPLIT = {
  app: { x: 20, y: 130, w: 712, h: 400 },
  terminal: { x: 748, y: 130, w: 712, h: 400 },
  note: { x: 20, y: 600, w: 1440, h: 460 },
};
const LABELS = { app: "Browser", terminal: "Terminal" };

/** The largest box with the page's shape inside a slot, centred across it. */
function fit(slot, viewport) {
  const scale = Math.min(slot.w / viewport.width, slot.h / viewport.height);
  const even = (value) => Math.floor(value / 2) * 2;
  const w = even(viewport.width * scale);
  const h = even(viewport.height * scale);
  return { x: slot.x + even((slot.w - w) / 2), y: slot.y, w, h };
}

export function layoutFor(focus, viewports) {
  const names = Object.keys(viewports);
  let slots;
  let note = BESIDE_SMALL;
  if (names.length === 1) {
    slots = { [names[0]]: LARGE };
    note = { ...BESIDE_SMALL, x: LARGE.x, w: LARGE.w };
  } else if (focus === "split") {
    slots = SPLIT;
    note = SPLIT.note;
  } else {
    slots = { app: SMALL, terminal: SMALL, [focus]: LARGE };
  }
  const panes = Object.fromEntries(
    names.map((name) => [name, fit(slots[name], viewports[name])]),
  );
  return { panes, note };
}

const escape = (text) =>
  text.replace(
    /[&<>"]/gu,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

const place = ({ x, y, w, h }) =>
  `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;

/** What a finished step shows under its label. */
function facts(timeline, step) {
  const lines = step.checks.map(({ text, ok }) =>
    ok ? ["ok", `✓ ${text}`] : ["no", `✗ ${text}`],
  );
  const { verdict } = timeline;
  if (verdict?.step === step.key) {
    const outcome = verdict.present
      ? "Bug present"
      : "Bug not present. Checked for";
    lines.push(["verdict", `${outcome}: ${verdict.text}`]);
  }
  const last = step === timeline.steps.at(-1);
  const stopped = step.error ?? (last && timeline.error?.split("\n")[0]);
  if (stopped) lines.push(["no", `Stopped: ${stopped}`]);
  return { lines, broke: Boolean(stopped) };
}

export function factsText(timeline, step) {
  return facts(timeline, step)
    .lines.map(([, text]) => text)
    .join(" ");
}

function planItem(timeline, item, index, finished) {
  const at = timeline.steps.findIndex((step) => step.key === item.key);
  if (at === -1 || at > index) {
    return `<li><span>${escape(item.label)}</span></li>`;
  }
  const step = timeline.steps[at];
  const seconds = (step.start - timeline.steps[0].start) / 1000;
  const time = `<time>${seconds.toFixed(1)}s</time>`;
  const done = at < index || finished;
  const { lines, broke } = facts(timeline, step);
  const state = !done ? "now" : broke ? "broke" : "done";
  const details = done
    ? lines.map(([kind, text]) => `<p class="${kind}">${escape(text)}</p>`)
    : [];
  return `<li class="${state}"><span>${escape(item.label)}</span>${time}${details.join("")}</li>`;
}

export function backgroundHtml(timeline, index, finished) {
  const { focus, note } = timeline.steps[index];
  const layout = layoutFor(focus, timeline.viewports);
  const panes = Object.entries(layout.panes).map(([name, box]) => {
    const active = focus === name || focus === "split";
    const frame = place({ ...box, h: box.h + BAR });
    return `<div class="pane ${active ? "active" : ""}" style="${frame}"><b>${LABELS[name]}</b></div>`;
  });
  const plan = timeline.plan.map((item) =>
    planItem(timeline, item, index, finished),
  );
  return `<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0}
    body{width:${CANVAS.width}px;height:${CANVAS.height}px;background:#161b22;color:#e6edf3;font:22px/1.4 "DejaVu Sans",sans-serif;position:relative;overflow:hidden;overflow-wrap:anywhere}
    .pane{position:absolute;border-radius:6px;background:#30363d;outline:2px solid #30363d}
    .pane.active{background:#1f6feb;outline-color:#1f6feb}
    .pane b{display:block;height:${BAR}px;padding:0 12px;font-size:17px;line-height:${BAR}px}
    .fit{position:absolute;overflow:hidden}
    .note{font-size:27px}
    .plan{font-size:20px}
    h1{font-size:1.25em;line-height:1.3;margin-bottom:.88em}
    ol{list-style:none;padding:0}
    li{position:relative;padding:.55em 3.5em .55em .8em;margin-bottom:.4em;border-left:4px solid #30363d;color:#8b949e}
    li.now{border-color:#e3b341;background:#2d2a1e;color:#fff}
    li.done{border-color:#3fb950;color:#e6edf3}
    li.broke{border-color:#ff7b72;color:#e6edf3}
    time{position:absolute;right:.6em;top:.75em;font-size:.8em;color:#8b949e}
    li p{font-size:.85em;margin:.4em -3.3em 0 0}
    .ok{color:#56d364}.no{color:#ff7b72}.verdict{color:#e3b341;font-weight:bold}
  </style>${panes.join("")}
  <div class="fit note" style="${place(layout.note)}">${escape(note)}</div>
  <div class="fit plan" style="${place({ x: 1484, y: 20, w: 416, h: 1040 })}"><h1>${escape(timeline.title)}</h1><ol>${plan.join("")}</ol></div>`;
}

/** Runs in the page: shrinks long captions and plans until nothing is cut off. */
export function shrinkToFit() {
  for (const box of document.querySelectorAll(".fit")) {
    let size = parseFloat(getComputedStyle(box).fontSize);
    while (box.scrollHeight > box.clientHeight && size > 8) {
      size -= 1;
      box.style.fontSize = `${size}px`;
    }
  }
}
