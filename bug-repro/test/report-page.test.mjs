import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  build,
  listFiles,
  makeFolder,
  makeResult,
} from "./fixtures/report/helpers.mjs";

async function page(t, changes, files, options) {
  const folder = await makeFolder(t, makeResult(changes), files);
  const { entry, printed } = await build(t, folder, folder.out, options);
  return { html: await readFile(entry, "utf8"), printed, folder };
}

const media = {
  "shots/a.PNG": "png",
  "video.mp4": "mp4",
  "server.log": "started",
};
const allEvidence = [
  { type: "screenshot", path: "shots/a.PNG", caption: "The cart total" },
  { type: "log", path: "server.log", caption: "Server log" },
  { type: "transcript", path: "transcript.txt", caption: "The API call" },
  { type: "video", path: "video.mp4", caption: "The whole run" },
];

test("shows every part of a reproduced bug, with a screenshot and the video first", async (t) => {
  const { html } = await page(
    t,
    { evidence: allEvidence, limitations: ["Only tried Chromium"] },
    media,
  );
  const order = [
    "Reproduced",
    "<h1>Total ignores the discount</h1>",
    "The cart shows the full price.",
    "acme/shop issue #12",
    "Tested on 1.2.0 (abc1234)",
    '<img src="media/screenshot-1.png" alt="The cart total"',
    "<video",
    ">Expected</h2>",
    ">Actual</h2>",
    "Steps to reproduce",
    "Terminal output",
    "Logs",
    "Environment",
    "Limitations",
    "Made with bug-repro",
  ];
  const body = html.slice(html.indexOf("<main>"));
  let from = 0;
  for (const text of order) {
    const found = body.indexOf(text, from);
    assert.notEqual(found, -1, `${text} is missing or out of order`);
    from = found;
  }
});

test("copies only the listed evidence", async (t) => {
  const { folder } = await page(
    t,
    { evidence: allEvidence },
    { ...media, "unlisted.txt": "private notes" },
  );
  assert.deepEqual(await listFiles(folder.out), [
    "index.html",
    "media/log-2.txt",
    "media/screenshot-1.png",
    "media/transcript-3.txt",
    "media/video-4.mp4",
  ]);
});

test("uses relative addresses, no script, no storage and nothing external", async (t) => {
  const { html } = await page(t, { evidence: allEvidence }, media);
  const addresses = [...html.matchAll(/\b(?:src|href)="([^"]*)"/gu)].map(
    (match) => match[1],
  );
  for (const address of addresses) {
    assert.match(
      address,
      /^(?:media\/|data:,$|https:\/\/github\.com\/acme\/shop\/issues\/12$)/u,
    );
  }
  assert.doesNotMatch(html, /<script|@import|url\(|localStorage|cookie/u);
});

const code = {
  cause: { summary: "CODE-CAUSE", locations: ["CODE-PLACE.ts:4"] },
  script: "CODE-SCRIPT.mjs",
  test: {
    patch: "CODE-TEST.diff",
    command: "CODE-COMMAND",
    output: "CODE-OUTPUT.txt",
    covers: "CODE-COVERS",
  },
};
const codeFiles = {
  "CODE-SCRIPT.mjs": "CODE-IN-SCRIPT",
  "CODE-TEST.diff": "CODE-IN-TEST",
  "CODE-OUTPUT.txt": "CODE-IN-OUTPUT",
};

test("leaves out the cause, script and test unless asked", async (t) => {
  const { html, printed, folder } = await page(t, code, codeFiles);
  assert.doesNotMatch(html, /CODE-/u);
  assert.deepEqual(await listFiles(folder.out), [
    "index.html",
    "media/transcript-1.txt",
  ]);
  assert.match(printed, /Left out of the report: cause, script, test\./u);
});

test("includes the cause, script and test when asked", async (t) => {
  const { html, printed, folder } = await page(t, code, codeFiles, {
    includeCode: true,
  });
  for (const text of [
    "Likely cause (not confirmed)",
    "CODE-CAUSE",
    "CODE-PLACE.ts:4",
    "CODE-COVERS",
    "$ CODE-COMMAND",
    "CODE-IN-OUTPUT",
    "CODE-IN-TEST",
    "CODE-IN-SCRIPT",
  ]) {
    assert.ok(html.includes(text), text);
  }
  assert.deepEqual(await listFiles(folder.out), [
    "index.html",
    "media/script-1.txt",
    "media/test-1.txt",
    "media/test-output-1.txt",
    "media/transcript-1.txt",
  ]);
  assert.doesNotMatch(printed, /Left out/u);
  await build(t, folder, folder.out, { includeCode: true });
});

test("scans the code it publishes for secrets", async (t) => {
  const key = `ghp_${"a1".repeat(20)}`;
  await assert.rejects(
    page(
      t,
      code,
      { ...codeFiles, "CODE-TEST.diff": key },
      { includeCode: true },
    ),
    /CODE-TEST\.diff, line 1: GitHub token/u,
  );
});

test("escapes every value", async (t) => {
  const bad = `"'><img src=x onerror=alert(1)>&`;
  const { html } = await page(
    t,
    {
      title: bad,
      summary: bad,
      expected: bad,
      actual: bad,
      steps: [bad],
      environment: [{ name: bad, value: bad }],
      evidence: allEvidence.map((item) => ({ ...item, caption: bad })),
      missingDetails: [bad],
      limitations: [bad],
      issueUrl: `https://example.com/"onmouseover="alert(1)`,
    },
    { ...media, "transcript.txt": bad, "server.log": "</code></pre><script>" },
  );
  assert.doesNotMatch(html, /<img src=x|<script|"onmouseover/u);
  assert.match(
    html,
    /alt="&quot;&#39;&gt;&lt;img src=x onerror=alert\(1\)&gt;&amp;"/u,
  );
});

test("needs-details leads with the questions", async (t) => {
  const { html } = await page(t, {
    status: "needs-details",
    missingDetails: ["Which browser?"],
  });
  const question = html.indexOf("Which browser?");
  assert.ok(question > html.indexOf("</header>"));
  assert.ok(question < html.indexOf(">Expected</h2>"));
  assert.ok(question < html.indexOf("Steps so far"));
});

test("other outcomes don't look like a confirmed bug", async (t) => {
  for (const [status, label, meaning] of [
    ["not-reproduced", "Not reproduced", "That doesn&#39;t prove it is gone"],
    ["already-fixed", "Already fixed", "but not in this one"],
    [
      "cannot-test",
      "Can't test here",
      "hasn&#39;t been confirmed or ruled out",
    ],
    ["blocked", "Blocked", "hasn&#39;t been confirmed or ruled out"],
  ]) {
    const { html } = await page(t, { status });
    assert.ok(html.includes(`<strong>${label}</strong>`));
    assert.ok(html.replaceAll("'", "&#39;").includes(meaning));
    assert.ok(html.includes(`<body class="${status}">`));
    assert.doesNotMatch(html, /Steps to reproduce|>Actual<\/h2>/u);
  }
});

test("leaves out empty sections and a missing issue", async (t) => {
  const { html } = await page(t, {
    status: "blocked",
    issueUrl: null,
    expected: "",
    actual: " ",
    steps: [],
    environment: [],
    evidence: [],
  });
  const body = html.slice(html.indexOf("<main>"));
  assert.doesNotMatch(
    body,
    /<section|<h2|<a |<video|<figure|class="comparison"/u,
  );
});

test("shows confidence in words", async (t) => {
  for (const [confidence, words] of [
    [0.95, "very high (95%)"],
    [0.7, "high (70%)"],
    [0.5, "moderate (50%)"],
    [0.1, "low (10%)"],
  ]) {
    const { html } = await page(t, { confidence });
    assert.ok(html.includes(`Confidence in this result: ${words}`));
  }
});

test("collapses long terminal text and shortens very long text", async (t) => {
  const short = await page(t, {});
  assert.doesNotMatch(short.html, /<details>/u);
  const long = await page(t, {}, { "transcript.txt": "row\n".repeat(60) });
  assert.match(long.html, /<summary>Show all \(60 lines\)/u);
  const huge = await page(t, {}, { "transcript.txt": "row\n".repeat(5000) });
  assert.match(huge.html, /Only the start is shown here/u);
  const wide = await page(t, {}, { "transcript.txt": "x".repeat(300_000) });
  assert.match(wide.html, /Only the start is shown here/u);
  assert.match(wide.html, /<code>x{200000}<\/code>/u);
});

test("cleans colour codes and redrawn lines from terminal text", async (t) => {
  const { html } = await page(
    t,
    {},
    { "transcript.txt": "\u001b[31mred\u001b[0m\r\n10%\r100%\n[exit 1]\n" },
  );
  assert.ok(
    html.includes(
      '<code>red\n100%\n<span class="exit failed">[exit 1]</span></code>',
    ),
  );
});
