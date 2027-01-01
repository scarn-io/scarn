import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { test } from "node:test";
import { findPersonalData, findSecrets } from "../src/report/scan.mjs";
import { build, makeFolder, makeResult } from "./fixtures/report/helpers.mjs";

// Joined at run time so that secret scanners don't flag this file.
const join = (...parts) => parts.join("");
const fake = "FAKE0fake1".repeat(5);
const githubToken = join("gh", "p_", fake.slice(0, 36));

const secrets = {
  "private key": join("-----BEGIN ", "RSA PRIVATE", " KEY-----"),
  "GitHub token": githubToken,
  "GitLab token": join("gl", "pat-", fake.slice(0, 20)),
  "AWS access key": join("AK", "IA", "FAKE".repeat(4)),
  "AWS secret key": join("aws_secret_", "access_key = ", fake.slice(0, 40)),
  "Slack token": join("xo", "xb-", "0000000000-fake"),
  "Anthropic API key": join("sk-", "ant-", fake),
  "OpenAI-style API key": join("sk-", "proj-", fake),
  "Stripe key": join("sk_", "live_", fake.slice(0, 24)),
  "Google API key": join("AI", "za", fake.slice(0, 35)),
  "npm token": join("np", "m_", fake.slice(0, 36)),
  "JSON web token": join("ey", "JfakeFAKE0.", "ey", "JfakeFAKE1.", "fakeFAKE2"),
  "Bearer credential": join("Authorization: Bea", "rer ", fake.slice(0, 24)),
  "Basic credential": join("Authorization: Ba", "sic ", "ZmFrZTpmYWtl"),
  "password in a URL": join("postgres://app:", "fakepass", "@db/shop"),
};

const kinds = (found) => found.map(({ kind }) => kind);

for (const [kind, secret] of Object.entries(secrets)) {
  test(`finds a ${kind} and its line`, () => {
    const found = findSecrets(`first\nvalue ${secret} end`);
    assert.ok(found.some((item) => item.kind === kind && item.line === 2));
  });
}

test("finds other forms of the same tokens", () => {
  for (const text of [
    join("github", "_pat_", fake),
    join("gh", "s_", fake.slice(0, 36)),
    join("AS", "IA", "FAKE".repeat(4)),
    join("sk-", fake.slice(0, 48)),
    join("-----BEGIN ", "PRIVATE", " KEY-----"),
    join("-----BEGIN ", "OPENSSH PRIVATE", " KEY-----"),
    join("redis://:", "fakepass", "@cache"),
    join("https://hooks.slack", ".com/services/T000/B000/", "fake"),
  ]) {
    assert.equal(findSecrets(text).length, 1);
  }
});

test("finds a secret split by control characters", () => {
  for (const code of ["\u001b[31m", "\u0008", "\u007f"]) {
    const split = githubToken.slice(0, 12) + code + githubToken.slice(12);
    assert.deepEqual(kinds(findSecrets(split)), ["GitHub token"]);
  }
});

test("ignores harmless values that look similar", () => {
  for (const text of [
    "356a192b7913b04c54574d18c28d46e6395428ab",
    "01a2cd53-d82a-7061-901a-072db0bb29a6",
    "http://localhost:3000/cart?at=a@b",
    "https://example.com:8080/@scope/package",
    "https://user:***@example.com",
    "postgres://app:$PASSWORD@db/shop",
    "Authorization: Bearer $TOKEN",
    "a bearer authentication-scheme-is-used",
    join("AK", "IAIOSFODNN7", "EXAMPLE"),
    "the task-force-is-a-very-long-kebab-case-name-in-css",
    "-----BEGIN PUBLIC KEY-----",
  ]) {
    assert.deepEqual(findSecrets(text), [], text);
  }
});

test("finds email addresses and home folders", () => {
  for (const text of ["mail pat@made-up-shop.io", "pat+x@mail.made-up.co.uk"]) {
    assert.deepEqual(kinds(findPersonalData(text)), ["email address"]);
  }
  for (const text of [
    "/Users/pat/shop",
    "at file:///home/pat/a.js",
    "C:\\Users\\pat\\a",
  ]) {
    assert.deepEqual(kinds(findPersonalData(text)), [
      "home folder path with a user name",
    ]);
  }
  assert.equal(findPersonalData("DB_PASSWORD=fakefake").length, 1);
});

test("ignores placeholder people, packages and paths", () => {
  for (const text of [
    "pat@example.com",
    "pat@mail.example.org",
    "pat@shop.test",
    "git@github.com:acme/shop.git",
    "react@19.0.0",
    "logo@2x.png",
    "/home/runner/work",
    "/Users/<name>/shop",
    "https://shop.test.example/home/settings",
    "DB_PASSWORD=$PASSWORD",
  ]) {
    assert.deepEqual(findPersonalData(text), [], text);
  }
});

test("a secret in any published value stops the build without showing it", async (t) => {
  const cases = {
    title: { title: githubToken },
    issueUrl: { issueUrl: `https://example.com/?key=${githubToken}` },
    summary: { summary: githubToken },
    expected: { expected: githubToken },
    actual: { actual: githubToken },
    "steps[1]": { steps: ["Open", githubToken] },
    "environment[0]": { environment: [{ name: "Key", value: githubToken }] },
    "missingDetails[0]": { missingDetails: [githubToken] },
    "limitations[0]": { limitations: [githubToken] },
    "evidence[0].caption": {
      evidence: [
        { type: "transcript", path: "transcript.txt", caption: githubToken },
      ],
    },
  };
  for (const [name, changes] of Object.entries(cases)) {
    const folder = await makeFolder(t, makeResult(changes));
    await assert.rejects(build(t, folder), (error) => {
      assert.ok(error.message.includes(`${name}, line 1: GitHub token`), name);
      assert.ok(!error.message.includes(githubToken));
      return true;
    });
    await assert.rejects(access(folder.out));
  }
});

test("a secret split across an environment name and value is found", async (t) => {
  const folder = await makeFolder(
    t,
    makeResult({
      environment: [
        { name: join("AWS_SECRET_", "ACCESS_KEY"), value: fake.slice(0, 40) },
      ],
    }),
  );
  await assert.rejects(
    build(t, folder),
    /environment\[0\], line 1: AWS secret key/u,
  );
});

test("a secret in a text file names the file and line", async (t) => {
  const folder = await makeFolder(t, makeResult(), {
    "transcript.txt": `$ env\nTOKEN=${githubToken}\n`,
  });
  await assert.rejects(build(t, folder), (error) => {
    assert.match(error.message, /transcript\.txt, line 2: GitHub token/u);
    assert.ok(!error.message.includes(githubToken));
    return true;
  });
});

test("personal data warns with its place, not its value, and still builds", async (t) => {
  const folder = await makeFolder(
    t,
    makeResult({ summary: "Mail pat@made-up-shop.io" }),
    { "transcript.txt": "ok\nat /Users/pat/shop/a.js\n" },
  );
  const { printed } = await build(t, folder);
  assert.match(printed, /summary, line 1: email address/u);
  assert.match(printed, /transcript\.txt, line 2: home folder path/u);
  assert.doesNotMatch(printed, /made-up-shop|\/Users\/pat/u);
});

test("says that images and video aren't scanned, only when there are some", async (t) => {
  const textOnly = await makeFolder(t, makeResult());
  assert.equal((await build(t, textOnly)).printed, "");
  const withImage = await makeFolder(
    t,
    makeResult({
      evidence: [{ type: "screenshot", path: "a.png", caption: "Cart" }],
    }),
    { "a.png": "png" },
  );
  assert.match(
    (await build(t, withImage)).printed,
    /Images and video are NOT scanned/u,
  );
});
