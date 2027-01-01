import assert from "node:assert/strict";
import {
  access,
  mkdir,
  readFile,
  readdir,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  build,
  listFiles,
  makeFolder,
  makeResult,
} from "./fixtures/report/helpers.mjs";

const MIB = 1024 * 1024;

const withEvidence = (type, path) =>
  makeResult({ evidence: [{ type, path, caption: "Evidence" }] });

async function rejectsWithoutOutput(t, folder, message) {
  await assert.rejects(build(t, folder), message);
  await assert.rejects(access(folder.out));
}

test("names the field that is wrong", async (t) => {
  const folder = await makeFolder(
    t,
    makeResult({
      confidence: 3,
      evidence: [{ type: "log", path: "../secret.log", caption: "" }],
    }),
  );
  await assert.rejects(build(t, folder), (error) => {
    assert.match(error.message, /confidence: /u);
    assert.match(error.message, /evidence\[0\]\.path: Use a path inside/u);
    assert.match(error.message, /evidence\[0\]\.caption: /u);
    return true;
  });
});

test("explains a missing or broken result file without quoting it", async (t) => {
  const broken = await makeFolder(t, {}, { "result.json": "PRIVATE {" });
  await assert.rejects(build(t, broken), (error) => {
    assert.match(error.message, /isn't valid JSON/u);
    assert.doesNotMatch(error.message, /PRIVATE/u);
    return true;
  });
  broken.resultPath = join(broken.source, "none.json");
  await assert.rejects(build(t, broken), /Can't read .*none\.json/u);
});

test("refuses missing files and folders", async (t) => {
  const missing = await makeFolder(t, withEvidence("log", "none.log"));
  await rejectsWithoutOutput(
    t,
    missing,
    /evidence\[0\] \(none\.log\): the file doesn't exist/u,
  );
  const directory = await makeFolder(t, withEvidence("log", "folder.log"));
  await mkdir(join(directory.source, "folder.log"));
  await rejectsWithoutOutput(t, directory, /isn't a file/u);
});

test("refuses links that lead outside the result folder", async (t) => {
  const file = await makeFolder(t, withEvidence("log", "linked.log"));
  await writeFile(join(file.root, "outside.log"), "outside");
  await symlink(
    join(file.root, "outside.log"),
    join(file.source, "linked.log"),
  );
  await rejectsWithoutOutput(t, file, /outside the result folder/u);

  const parent = await makeFolder(t, withEvidence("log", "logs/a.log"));
  await mkdir(join(parent.root, "elsewhere"));
  await writeFile(join(parent.root, "elsewhere", "a.log"), "outside");
  await symlink(join(parent.root, "elsewhere"), join(parent.source, "logs"));
  await rejectsWithoutOutput(t, parent, /outside the result folder/u);
});

test("accepts a link inside the folder but checks what it points to", async (t) => {
  const good = await makeFolder(t, withEvidence("log", "linked.log"), {
    "real.log": "fine",
  });
  await symlink("real.log", join(good.source, "linked.log"));
  await build(t, good);
  assert.equal(
    await readFile(join(good.out, "media/log-1.txt"), "utf8"),
    "fine",
  );

  const page = await makeFolder(t, withEvidence("log", "linked.log"), {
    "page.html": "<script>",
  });
  await symlink("page.html", join(page.source, "linked.log"));
  await rejectsWithoutOutput(t, page, /a log must be one of/u);
});

test("accepts only sensible file types", async (t) => {
  for (const [type, path] of [
    ["log", "a.html"],
    ["transcript", "a.htm"],
    ["screenshot", "a.svg"],
    ["screenshot", "a.html"],
    ["video", "a.png"],
    ["log", "noextension"],
  ]) {
    const folder = await makeFolder(t, withEvidence(type, path), {
      [path]: "x",
    });
    await rejectsWithoutOutput(
      t,
      folder,
      new RegExp(`a ${type} must be one of`, "u"),
    );
  }
});

test("refuses the script or result listed as evidence", async (t) => {
  const script = await makeFolder(
    t,
    { ...withEvidence("log", "copy.txt"), script: "./copy.txt" },
    { "copy.txt": "code" },
  );
  await rejectsWithoutOutput(
    t,
    script,
    /recording script, which isn't evidence/u,
  );
  const result = await makeFolder(t, withEvidence("log", "result.json"));
  await rejectsWithoutOutput(t, result, /result file, which isn't evidence/u);
});

test("refuses text that can't be scanned", async (t) => {
  const utf16 = await makeFolder(t, makeResult(), {
    "transcript.txt": Buffer.from("\ufeffhello", "utf16le"),
  });
  await rejectsWithoutOutput(t, utf16, /isn't UTF-8 text/u);
  const binary = await makeFolder(t, makeResult(), {
    "transcript.txt": "a\0b",
  });
  await rejectsWithoutOutput(t, binary, /contains binary data/u);
});

test("keeps to the size limits", async (t) => {
  const large = await makeFolder(t, withEvidence("video", "a.mp4"), {
    "a.mp4": "",
  });
  await truncate(join(large.source, "a.mp4"), 100 * MIB + 1);
  await rejectsWithoutOutput(t, large, /larger than 100 MiB/u);

  const paths = ["a.png", "b.png", "c.png"];
  const total = await makeFolder(
    t,
    makeResult({
      evidence: paths.map((path) => ({
        type: "screenshot",
        path,
        caption: "Run",
      })),
    }),
    Object.fromEntries(paths.map((path) => [path, ""])),
  );
  for (const path of paths) await truncate(join(total.source, path), 84 * MIB);
  await rejectsWithoutOutput(t, total, /The limit is 250 MiB/u);
});

test("keeps to 1,000 files, counting the page", async (t) => {
  const evidence = (length) =>
    Array.from({ length }, () => ({
      type: "screenshot",
      path: "a.png",
      caption: "Cart",
    }));
  const over = await makeFolder(t, makeResult({ evidence: evidence(1000) }), {
    "a.png": "x",
  });
  await rejectsWithoutOutput(t, over, /1001 files. The limit is 1000/u);
  const most = await makeFolder(t, makeResult({ evidence: evidence(999) }), {
    "a.png": "x",
  });
  await build(t, most);
  assert.equal((await listFiles(most.out)).length, 1000);
});

test("replaces an earlier report completely", async (t) => {
  const folder = await makeFolder(t, makeResult());
  await build(t, folder);
  await writeFile(
    folder.resultPath,
    JSON.stringify(
      makeResult({ status: "blocked", evidence: [], title: "Second" }),
    ),
  );
  await build(t, folder);
  assert.deepEqual(await listFiles(folder.out), ["index.html"]);
  assert.match(
    await readFile(join(folder.out, "index.html"), "utf8"),
    /Second/u,
  );
});

test("a failed build leaves the earlier report and no scraps", async (t) => {
  const folder = await makeFolder(t, makeResult());
  await build(t, folder);
  const before = await readFile(join(folder.out, "index.html"), "utf8");
  await writeFile(
    folder.resultPath,
    JSON.stringify(withEvidence("log", "none.log")),
  );
  await assert.rejects(build(t, folder));
  assert.equal(await readFile(join(folder.out, "index.html"), "utf8"), before);
  assert.deepEqual((await readdir(folder.root)).sort(), ["report", "source"]);
});

test("a write that fails part way leaves nothing behind", async (t) => {
  const folder = await makeFolder(t, withEvidence("screenshot", "a.png"), {
    "a.png": "x",
  });
  const { writeOutput } = await import("../src/report/output.mjs");
  await assert.rejects(
    writeOutput(folder.out, "page", [
      { file: "screenshot-1.png", source: join(folder.source, "a.png") },
      { file: "screenshot-2.png", source: join(folder.source, "gone.png") },
    ]),
  );
  assert.deepEqual(await readdir(folder.root), ["source"]);
});

test("won't replace a folder that isn't an earlier report", async (t) => {
  const folder = await makeFolder(t, makeResult());
  await mkdir(folder.out);
  await writeFile(join(folder.out, "index.html"), "someone's site");
  await assert.rejects(build(t, folder), /aren't from an earlier report/u);
  assert.deepEqual(await listFiles(folder.out), ["index.html"]);

  const edited = await makeFolder(t, makeResult());
  await build(t, edited);
  await writeFile(join(edited.out, "media", "notes.txt"), "keep me");
  await assert.rejects(build(t, edited), /aren't from an earlier report/u);
  assert.equal(
    await readFile(join(edited.out, "media", "notes.txt"), "utf8"),
    "keep me",
  );
});

test("accepts an empty folder and refuses a file as output", async (t) => {
  const folder = await makeFolder(t, makeResult());
  await mkdir(folder.out);
  await build(t, folder);
  const file = join(folder.root, "file");
  await writeFile(file, "keep me");
  await assert.rejects(build(t, folder, file), /is a file/u);
  assert.equal(await readFile(file, "utf8"), "keep me");
});

test("output in or over the source folder never harms the evidence", async (t) => {
  const folder = await makeFolder(t, withEvidence("log", "logs/a.log"), {
    "logs/a.log": "log",
  });
  const before = await listFiles(folder.source);
  const alias = join(folder.root, "alias");
  await symlink(folder.source, alias);
  for (const out of [
    folder.source,
    folder.root,
    join(folder.source, "logs"),
    alias,
  ]) {
    await assert.rejects(
      build(t, folder, out),
      /holds the result or its evidence/u,
    );
    assert.deepEqual(await listFiles(folder.source), before);
  }
  const inside = join(folder.source, "report");
  await build(t, folder, inside);
  await build(t, folder, inside);
  assert.deepEqual(
    await listFiles(folder.source),
    [...before, "report/index.html", "report/media/log-1.txt"].sort(),
  );
});
