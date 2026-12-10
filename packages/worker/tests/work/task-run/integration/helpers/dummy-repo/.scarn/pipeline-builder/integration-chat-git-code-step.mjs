import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../..", import.meta.url));

function git(args) {
  const result = spawnSync(
    "git",
    [
      "-c",
      "safe.directory=*",
      "-c",
      "http.sslVerify=false",
      "-C",
      repo,
      ...args,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    },
  );
  return {
    status: result.status,
    stdout: (result.stdout ?? "").trim(),
    stderr: result.stderr ?? "",
  };
}

/**
 * Stands in for a chat agent's shell in the container. Reports the checkout
 * it starts on; with `commit`, creates `input.branch` (or stays on the
 * checked-out branch when it is null) and commits; with `pushUrl`, pushes
 * that branch there (origin as the container reaches it).
 */
function integrationChatGitCodeStep(input) {
  const before = {
    branch: git(["branch", "--show-current"]).stdout,
    head: git(["rev-parse", "HEAD"]).stdout,
    upstream: git(["rev-parse", "--abbrev-ref", "@{upstream}"]).stdout,
  };
  let push = null;
  if (input.commit) {
    if (input.branch) git(["checkout", "-b", input.branch]);
    writeFileSync(`${repo}/chat-change.txt`, "changed by the chat\n");
    git(["add", "chat-change.txt"]);
    git(["commit", "--no-gpg-sign", "-m", "chat change"]);
    if (input.pushUrl) {
      const branch = git(["branch", "--show-current"]).stdout;
      const result = git(["push", input.pushUrl, `HEAD:refs/heads/${branch}`]);
      push = { status: result.status, stderr: result.stderr };
    }
  }
  return {
    summary: "chat git",
    before,
    head: git(["rev-parse", "HEAD"]).stdout,
    push,
  };
}

export const chatGitStep = {
  key: "integration-step",
  name: "Integration Step",
  version: 1,
  kind: "code",
  entrypoint: { fn: integrationChatGitCodeStep },
};
