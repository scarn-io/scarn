export const STYLES = `
:root {
  color-scheme: light dark;
  --paper: #f1f4f7;
  --ink: #18212f;
  --muted: #536071;
  --rule: #c9d2dc;
  --tint: #e2e8ee;
  --expected: #0f6678;
  --actual: #b01e54;
  --waiting: #855600;
  --stopped: #5a45a8;
  --terminal: #1b2433;
  --display: "DIN Alternate", Bahnschrift, "Roboto Condensed", "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif;
  --body: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --mono: ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #171e2a;
    --ink: #e4e9f0;
    --muted: #a0adbd;
    --rule: #354153;
    --tint: #232d3c;
    --expected: #66c5d6;
    --actual: #ff86aa;
    --waiting: #e7b85c;
    --stopped: #b9abf7;
    --terminal: #0d131d;
  }
}
.reproduced { --status: var(--actual); }
.not-reproduced { --status: var(--muted); }
.already-fixed { --status: var(--expected); }
.cannot-test { --status: var(--stopped); }
.needs-details { --status: var(--waiting); }
.blocked { --status: var(--stopped); }

* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font: 1.0625rem/1.6 var(--body);
  overflow-wrap: anywhere;
}
main, footer {
  max-width: 68rem;
  margin: 0 auto;
  padding: 0 clamp(1.125rem, 4vw, 2.5rem);
}
main { padding-top: clamp(1.75rem, 5vw, 3.5rem); }
h1, h2, p, ol, ul, dl, dd, figure, pre { margin: 0; padding: 0; }
h1, h2, .status strong, .trace span { font-family: var(--display); font-weight: 700; }
h1 {
  max-width: 24ch;
  margin-top: 0.75rem;
  font-size: clamp(2rem, 5.4vw, 3.5rem);
  line-height: 1.06;
  letter-spacing: -0.01em;
  text-wrap: balance;
}
h2 { font-size: 1.25rem; line-height: 1.3; }
a { color: var(--expected); text-underline-offset: 0.2em; }
a:hover { text-decoration-thickness: 2px; }
:focus-visible { outline: 3px solid var(--expected); outline-offset: 3px; }
code { font-family: var(--mono); font-size: 0.9em; }
h1 code { font-size: 0.82em; letter-spacing: -0.05em; }
p code, li code, dd code, figcaption code {
  padding: 0.1em 0.3em;
  border-radius: 0.25em;
  background: var(--tint);
}
p, li, dd { white-space: pre-line; }

.status { color: var(--muted); white-space: normal; }
.status strong { margin-right: 0.5rem; color: var(--status); font-size: 1.25rem; }
.finding { max-width: 62ch; margin-top: 1.125rem; font-size: 1.1875rem; }
.facts {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.75rem;
  margin-top: 1rem;
  color: var(--muted);
  font-size: 0.9375rem;
  list-style: none;
}

.trace { position: relative; height: 84px; margin-top: 1.25rem; }
.trace:not(.forked) { height: 48px; overflow: hidden; }
.trace svg { display: block; width: 100%; height: 84px; }
.trace path { fill: none; stroke-width: 3; vector-effect: non-scaling-stroke; }
.trace .actual { stroke: var(--status); }
.trace .expected { stroke: var(--expected); stroke-dasharray: 7 6; }
.trace .unknown { stroke: var(--muted); stroke-dasharray: 2 9; }
.trace .ticks { stroke: var(--status); }
.trace span {
  position: absolute;
  right: 0;
  top: 0;
  color: var(--status);
  font-size: 0.9375rem;
  line-height: 20px;
}
.trace.forked span:first-of-type { color: var(--expected); }
.trace.forked span + span { top: 48px; }

.video, .lead { margin-top: 1.5rem; }
.lead a { display: block; }
.lead img { max-height: 70vh; }
.cause ul { margin-top: 0.75rem; }
.video video {
  display: block;
  width: 100%;
  max-height: 85vh;
  aspect-ratio: auto 16 / 9;
  border-radius: 6px;
  background: var(--terminal);
}
figcaption { margin-top: 0.625rem; color: var(--muted); font-size: 0.9375rem; line-height: 1.5; }

.comparison {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
  gap: 1.75rem 2.5rem;
  margin-top: 3rem;
}
.comparison section { padding-top: 0.875rem; border-top: 3px solid var(--status); }
.comparison .expected { border-top: 3px dashed var(--expected); }
.comparison .expected h2 { color: var(--expected); }
.comparison .actual h2 { color: var(--status); }
.comparison p { max-width: 60ch; margin-top: 0.375rem; }

main > section {
  display: grid;
  grid-template-columns: 11rem minmax(0, 1fr);
  gap: 0.875rem 2.5rem;
  margin-top: 3.5rem;
}
ol, ul { padding-left: 1.5rem; }
.facts { padding-left: 0; }
section li + li { margin-top: 0.5rem; }
li::marker { color: var(--muted); }
section li { max-width: 66ch; padding-left: 0.375rem; }
.steps ol, .questions ol { padding-left: 2rem; }
.steps li::marker, .questions li::marker {
  color: var(--status);
  font-family: var(--display);
  font-weight: 700;
  font-size: 1.1875rem;
}
.needs-details .questions li { font-size: 1.1875rem; }

.screenshots > div {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.75rem 1.5rem;
}
.screenshots figure:last-child:nth-child(odd) { grid-column: 1 / -1; }
.screenshots a { display: block; }
.lead img, .screenshots img {
  display: block;
  max-width: 100%;
  height: auto;
  border: 1px solid var(--rule);
  border-radius: 6px;
}

.terminal + .terminal { margin-top: 2rem; }
.terminal figcaption { margin: 0 0 0.625rem; }
.terminal pre {
  padding: 1rem 1.125rem;
  border-radius: 6px;
  background: var(--terminal);
  color: #d5dde8;
  font: 0.8125rem/1.6 var(--mono);
  white-space: pre-wrap;
}
.terminal pre code { font-size: inherit; }
.terminal b { color: #fff; }
.terminal .exit { color: #9fadbf; }
.terminal .failed { color: #ff9cb9; }
summary { width: fit-content; padding: 0.25rem 0; cursor: pointer; font-weight: 600; }
details[open] summary { margin-bottom: 0.5rem; }
.cut { margin-top: 0.5rem; color: var(--muted); font-size: 0.9375rem; }

dl > div { display: grid; grid-template-columns: 11rem minmax(0, 1fr); gap: 0 1.5rem; padding: 0.375rem 0; }
dl > div:first-child { padding-top: 0; }
dt { color: var(--muted); }

footer { margin-top: 4.5rem; padding-bottom: 2.5rem; color: var(--muted); font-size: 0.875rem; }

@media (max-width: 46rem) {
  body { font-size: 1rem; }
  .status strong { display: block; }
  .finding, .needs-details .questions li { font-size: 1.0625rem; }
  main > section { grid-template-columns: minmax(0, 1fr); margin-top: 2.75rem; }
  .screenshots > div { grid-template-columns: minmax(0, 1fr); }
  .comparison { margin-top: 2.25rem; }
  .terminal pre { padding: 0.875rem; font-size: 0.75rem; }
}
@media (max-width: 30rem) {
  dl > div { grid-template-columns: minmax(0, 1fr); }
}
@media print {
  .video video { max-height: 40vh; }
  figure, li { break-inside: avoid; }
}
`;
