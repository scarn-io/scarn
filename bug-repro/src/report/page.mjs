import { escapeHtml, prose, terminal } from "./html.mjs";
import { STYLES } from "./styles.mjs";

export const GENERATOR = '<meta name="generator" content="bug-repro">';

const STATUS = {
  reproduced: {
    label: "Reproduced",
    meaning: "The bug happened when these steps were followed.",
    actual: "Actual",
    steps: "Steps to reproduce",
  },
  "not-reproduced": {
    label: "Not reproduced",
    meaning:
      "The bug didn't show up in this attempt. That doesn't prove it is gone.",
    actual: "Actual, in this attempt",
    steps: "Steps tried",
  },
  "already-fixed": {
    label: "Already fixed",
    meaning: "The bug happens in an older version, but not in this one.",
    actual: "Actual, in this version",
    steps: "Steps tried",
  },
  "cannot-test": {
    label: "Can't test here",
    meaning:
      "This setup doesn't have what the bug needs, so it hasn't been confirmed or ruled out.",
    actual: "Actual, not confirmed",
    steps: "Steps so far",
  },
  "needs-details": {
    label: "Needs details",
    meaning: "The bug report doesn't say enough to try this yet.",
    actual: "Actual, not confirmed",
    steps: "Steps so far",
  },
  blocked: {
    label: "Blocked",
    meaning:
      "The app or a tool couldn't be run, so the bug hasn't been confirmed or ruled out.",
    actual: "Actual, not confirmed",
    steps: "Steps so far",
  },
};

const MAX_TICKS = 24;

const hasText = (text) => text.trim() !== "";

function line(name, path) {
  return `<path class="${name}" d="${path}"/>`;
}

/** The run drawn as a line: one tick per step, then what became of it. */
function trace(status, stepCount) {
  const drawings = {
    reproduced: {
      lines:
        line("expected", "M600 26H1000") +
        line("actual", "M0 26H600C650 26 650 74 700 74H1000"),
      labels: ["Expected", "Actual"],
    },
    "not-reproduced": {
      lines: line("expected", "M0 32H1000") + line("actual", "M0 26H1000"),
      labels: ["No difference seen"],
    },
    "needs-details": {
      lines: line("unknown", "M0 26H1000"),
      labels: ["Not tried yet"],
    },
    blocked: {
      lines:
        line("actual", "M0 26H600M600 10V42") + line("unknown", "M612 26H1000"),
      labels: ["Not reached"],
    },
  };
  const { lines, labels } =
    drawings[status] ??
    drawings[status === "already-fixed" ? "not-reproduced" : "blocked"];
  const tickCount =
    status === "needs-details" || stepCount > MAX_TICKS ? 0 : stepCount;
  const ticks = Array.from({ length: tickCount }, (_, index) => {
    const x = Math.round((560 * (index + 0.5)) / tickCount);
    return `M${x} 18V34`;
  }).join("");
  return `<div class="trace${labels.length > 1 ? " forked" : ""}" aria-hidden="true">
<svg viewBox="0 0 1000 84" preserveAspectRatio="none">${lines}${ticks && line("ticks", ticks)}</svg>
${labels.map((label) => `<span>${label}</span>`).join("")}
</div>`;
}

function issueLink(issueUrl) {
  const url = new URL(issueUrl);
  const github =
    url.hostname === "github.com" &&
    /^\/([^/]+\/[^/]+)\/issues\/(\d+)/u.exec(url.pathname);
  const text = github
    ? `${github[1]} issue #${github[2]}`
    : `Issue on ${url.hostname}`;
  return `<a href="${escapeHtml(url.href)}" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
}

function confidence(value) {
  const word =
    value >= 0.9
      ? "very high"
      : value >= 0.7
        ? "high"
        : value >= 0.4
          ? "moderate"
          : "low";
  return `Confidence in this result: ${word} (${Math.round(value * 100)}%)`;
}

function header(result, status) {
  const facts = [
    ...(result.issueUrl ? [issueLink(result.issueUrl)] : []),
    ...(hasText(result.tested) ? [`Tested on ${prose(result.tested)}`] : []),
    confidence(result.confidence),
  ];
  return `<header>
<p class="status"><strong>${status.label}</strong> <span>${status.meaning}</span></p>
<h1>${prose(result.title)}</h1>
<p class="finding">${prose(result.summary)}</p>
<ul class="facts">${facts.map((fact) => `<li>${fact}</li>`).join("")}</ul>
${trace(result.status, result.steps.length)}
</header>`;
}

function section(title, body, name = "") {
  return `<section${name && ` class="${name}"`}>
<h2>${title}</h2>
<div>${body}</div>
</section>`;
}

function listSection(title, items, tag, name) {
  const filled = items.filter(hasText);
  if (filled.length === 0) return "";
  const rows = filled.map((item) => `<li>${prose(item)}</li>`).join("\n");
  return section(title, `<${tag}>\n${rows}\n</${tag}>`, name);
}

function comparison({ expected, actual }, status) {
  const sides = [
    ["expected", "Expected", expected],
    ["actual", status.actual, actual],
  ].filter(([, , text]) => hasText(text));
  if (sides.length === 0) return "";
  return `<div class="comparison">
${sides.map(([name, title, text]) => `<section class="${name}"><h2>${title}</h2><p>${prose(text)}</p></section>`).join("\n")}
</div>`;
}

function videos(items) {
  return items
    .map(
      ({ file, caption }) => `<figure class="video">
<video src="media/${file}#t=0.1" controls playsinline preload="metadata" aria-label="${escapeHtml(caption)}"></video>
<figcaption>${prose(caption)}</figcaption>
</figure>`,
    )
    .join("\n");
}

function screenshot({ file, caption }, name = "") {
  return `<figure${name && ` class="${name}"`}>
<a href="media/${file}"><img src="media/${file}" alt="${escapeHtml(caption)}"></a>
<figcaption>${prose(caption)}</figcaption>
</figure>`;
}

function screenshots(items) {
  if (items.length === 0) return "";
  return section(
    "More screenshots",
    items.map((item) => screenshot(item)).join("\n"),
    "screenshots",
  );
}

function terminalFigure({ file, caption, text }) {
  const { html, lineCount, cut, long } = terminal(text);
  const count = `${lineCount.toLocaleString("en")} ${lineCount === 1 ? "line" : "lines"}`;
  const note = cut
    ? '<p class="cut">Only the start is shown here. The text file has everything.</p>'
    : "";
  const output = `<pre><code>${html}</code></pre>${note}`;
  return `<figure class="terminal">
<figcaption>${prose(caption)} <a href="media/${file}">Open the text file</a></figcaption>
${long ? `<details><summary>Show all (${count})</summary>${output}</details>` : output}
</figure>`;
}

function terminals(title, items) {
  if (items.length === 0) return "";
  return section(title, items.map(terminalFigure).join("\n"));
}

function cause(value) {
  if (value === null) return "";
  const places = value.locations
    .filter(hasText)
    .map((place) => `<li><code>${escapeHtml(place)}</code></li>`);
  return section(
    "Likely cause (not confirmed)",
    `<p>${prose(value.summary)}</p>${places.length > 0 ? `<ul>${places.join("")}</ul>` : ""}`,
    "cause",
  );
}

function failingTest(test, [patch, output]) {
  if (test === null) return "";
  return section(
    "Failing test",
    [
      `<p>${prose(test.covers)}</p>`,
      terminalFigure({
        ...output,
        caption: "It fails like this.",
        text: `$ ${test.command}\n${output.text}`,
      }),
      terminalFigure({ ...patch, caption: "The test, as a patch." }),
    ].join("\n"),
  );
}

function environment(items) {
  const filled = items.filter(
    ({ name, value }) => hasText(name) && hasText(value),
  );
  if (filled.length === 0) return "";
  const rows = filled.map(
    ({ name, value }) =>
      `<div><dt>${prose(name)}</dt><dd>${prose(value)}</dd></div>`,
  );
  return section("Environment", `<dl>\n${rows.join("\n")}\n</dl>`);
}

export function renderPage(result, evidence) {
  const status = STATUS[result.status];
  const ofType = (type) => evidence.filter((item) => item.type === type);
  const needsDetails = result.status === "needs-details";
  const questions = listSection(
    needsDetails ? "What we need to know" : "Open questions",
    result.missingDetails,
    "ol",
    "questions",
  );
  const [lead, ...otherScreenshots] = ofType("screenshot");
  const code = [...ofType("test"), ...ofType("test-output")];
  const pageTitle = escapeHtml(
    `${status.label}: ${result.title.replaceAll("`", "")}`,
  );
  const parts = [
    header(result, status),
    needsDetails ? questions : "",
    lead ? screenshot(lead, "lead") : "",
    videos(ofType("video")),
    comparison(result, status),
    listSection(status.steps, result.steps, "ol", "steps"),
    cause(result.cause),
    listSection("Workaround", [result.workaround ?? ""], "ul"),
    screenshots(otherScreenshots),
    terminals("Terminal output", ofType("transcript")),
    terminals("Logs", ofType("log")),
    failingTest(result.test, code),
    terminals(
      "Recording script",
      ofType("script").map((item) => ({
        ...item,
        caption: "Run it with `bug-repro record`.",
      })),
    ),
    listSection("Related", result.related, "ul"),
    needsDetails ? "" : questions,
    environment(result.environment),
    listSection("Limitations", result.limitations, "ul"),
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
${GENERATOR}
<title>${pageTitle}</title>
<meta name="description" content="${escapeHtml(result.summary)}">
<meta property="og:type" content="article">
<meta property="og:title" content="${pageTitle}">
<meta property="og:description" content="${escapeHtml(result.summary)}">
<link rel="icon" href="data:,">
<style>${STYLES}</style>
</head>
<body class="${result.status}">
<main>
${parts.filter(Boolean).join("\n")}
</main>
<footer>Made with bug-repro</footer>
</body>
</html>
`;
}
