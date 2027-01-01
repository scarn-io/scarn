import assert from "node:assert/strict";
import { test } from "node:test";
import { resultSchema } from "../src/result.mjs";
import { makeResult } from "./fixtures/report/helpers.mjs";

function problems(changes) {
  const parsed = resultSchema.safeParse(makeResult(changes));
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.path.join("."));
}

test("accepts a complete result", () => {
  assert.deepEqual(problems({}), []);
});

test("a reproduced bug needs steps, evidence, expected and actual", () => {
  assert.deepEqual(
    problems({ steps: [], evidence: [], actual: "", expected: "" }).sort(),
    ["actual", "evidence", "expected", "steps"],
  );
});

test("needs-details needs a question", () => {
  assert.deepEqual(problems({ status: "needs-details" }), ["missingDetails"]);
  assert.deepEqual(
    problems({ status: "needs-details", missingDetails: ["Which browser?"] }),
    [],
  );
});

test("not-reproduced and blocked may have no evidence", () => {
  for (const status of ["not-reproduced", "blocked"]) {
    assert.deepEqual(
      problems({ status, steps: [], evidence: [], actual: "", expected: "" }),
      [],
    );
  }
});

test("allows one video and about 200 words of comment", () => {
  const video = { type: "video", path: "a.mp4", caption: "Run" };
  assert.deepEqual(problems({ evidence: [video, video] }), ["evidence"]);
  const cause = { summary: "word ".repeat(100), locations: [] };
  assert.deepEqual(problems({ cause, summary: "word ".repeat(100) }), []);
  assert.deepEqual(problems({ cause, summary: "word ".repeat(101) }), [
    "summary",
  ]);
});

test("a result says which version was tried", () => {
  assert.deepEqual(problems({ tested: "" }), ["tested"]);
  assert.deepEqual(problems({ status: "blocked", tested: "" }), []);
});

test("the issue link must be http or https", () => {
  for (const issueUrl of ["javascript:alert(1)", "file:///etc/hosts", "nope"]) {
    assert.deepEqual(problems({ issueUrl }), ["issueUrl"]);
  }
  assert.deepEqual(problems({ issueUrl: null }), []);
});

test("paths must stay inside the result folder", () => {
  for (const path of [
    "/a.txt",
    "../a.txt",
    "a/../../b.txt",
    "C:\\a.txt",
    "\\a.txt",
    "",
  ]) {
    const evidence = [{ type: "log", path, caption: "Log" }];
    assert.ok(problems({ evidence }).includes("evidence.0.path"), path);
    assert.ok(problems({ script: path }).includes("script"), path);
  }
});

test("rejects unknown versions, statuses and evidence types, and odd confidence", () => {
  assert.deepEqual(problems({ version: 2 }), ["version"]);
  assert.deepEqual(problems({ status: "fixed" }), ["status"]);
  assert.deepEqual(problems({ confidence: 1.1 }), ["confidence"]);
  assert.deepEqual(problems({ confidence: -0.1 }), ["confidence"]);
  assert.deepEqual(
    problems({ evidence: [{ type: "page", path: "a.html", caption: "Page" }] }),
    ["evidence.0.type"],
  );
});
