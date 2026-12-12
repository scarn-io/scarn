import { describe, expect, test } from "bun:test";
import {
  confirmCreateFromRemoteMessage,
  tryCreateProjectFromGitUrl,
  type CreateProjectResult,
  type ProjectCreatePorts,
} from "../src/lib/init-project-create";
import { createReporterRecorder as createRecorder } from "./utils";

/**
 * `init`'s plain-`gitUrl` creation: any remote, after a confirm prompt. Every
 * miss comes back as `skipped` so `init` falls back to the browser hand-off.
 */

const REMOTE = "https://user:secret@gitlab.com/acme/voc-viewer.git";
const CLEAN_REMOTE = "https://gitlab.com/acme/voc-viewer.git";

function fakePorts(input: { confirm?: boolean; create?: CreateProjectResult }) {
  const confirmations: string[] = [];
  const created: Array<{ name: string; gitUrl: string }> = [];
  const written: string[] = [];
  const ports: ProjectCreatePorts = {
    confirm: (message) => {
      confirmations.push(message);
      return Promise.resolve(input.confirm ?? true);
    },
    create: (args) => {
      created.push(args);
      return Promise.resolve(
        input.create ?? {
          status: "created",
          project: {
            projectId: "p-1",
            slug: "voc-viewer",
            ownerUsername: "connor",
          },
        },
      );
    },
    writeConfig: (project) => {
      written.push(project);
      return Promise.resolve();
    },
  };
  return { ports, confirmations, created, written };
}

describe("tryCreateProjectFromGitUrl", () => {
  test("creates from the credential-free remote and writes the config", async () => {
    const { reporter, tasks } = createRecorder();
    const fake = fakePorts({});

    const result = await tryCreateProjectFromGitUrl({
      interactive: true,
      reporter,
      remoteUrl: REMOTE,
      suggestedName: "voc-viewer",
      ports: fake.ports,
    });

    expect(result).toEqual({
      status: "created",
      projectId: "p-1",
      project: "connor/voc-viewer",
    });
    expect(fake.confirmations).toEqual([
      confirmCreateFromRemoteMessage("voc-viewer", CLEAN_REMOTE),
    ]);
    expect(fake.created).toEqual([
      { name: "voc-viewer", gitUrl: CLEAN_REMOTE },
    ]);
    expect(fake.written).toEqual(["connor/voc-viewer"]);
    expect(tasks.map((task) => task.message)).toContain(
      `Created connor/voc-viewer from ${CLEAN_REMOTE}`,
    );
  });

  test("skips without prompting in a non-interactive terminal", async () => {
    const { reporter } = createRecorder();
    const fake = fakePorts({});

    const result = await tryCreateProjectFromGitUrl({
      interactive: false,
      reporter,
      remoteUrl: REMOTE,
      suggestedName: "voc-viewer",
      ports: fake.ports,
    });

    expect(result).toEqual({ status: "skipped", reason: "noninteractive" });
    expect(fake.confirmations).toEqual([]);
  });

  test("skips when declined", async () => {
    const { reporter } = createRecorder();
    const fake = fakePorts({ confirm: false });

    const result = await tryCreateProjectFromGitUrl({
      interactive: true,
      reporter,
      remoteUrl: REMOTE,
      suggestedName: "voc-viewer",
      ports: fake.ports,
    });

    expect(result).toEqual({ status: "skipped", reason: "declined" });
    expect(fake.created).toEqual([]);
  });

  test("skips with a warning when the API refuses", async () => {
    const { reporter, calls } = createRecorder();
    const fake = fakePorts({
      create: { status: "failed", reason: "HTTP 409: name taken" },
    });

    const result = await tryCreateProjectFromGitUrl({
      interactive: true,
      reporter,
      remoteUrl: REMOTE,
      suggestedName: "voc-viewer",
      ports: fake.ports,
    });

    expect(result).toEqual({ status: "skipped", reason: "create-failed" });
    expect(fake.written).toEqual([]);
    expect(calls.some((call) => call.message.includes("name taken"))).toBe(
      true,
    );
  });
});
