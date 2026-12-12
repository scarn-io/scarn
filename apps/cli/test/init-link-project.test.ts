import type { createScarnClient } from "@scarn/sdk";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readProjectConfig, resolveGitRepository } from "@scarn/worker";
import { linkInitProject, type LinkProjectPorts } from "../src/commands/init";
import type { ResolvedRepository } from "../src/lib/init-repository-resolution";
import { createReporterRecorder as createRecorder } from "./utils";

/**
 * `init` run from a nested directory of a repo must still anchor
 * `.scarn/scarn.jsonc` at the repository root — both when an existing
 * project matches and when it only appears after the browser hand-off.
 */

const REMOTE_URL = "git@github.com:acme/my-repo.git";

function fakeClient(
  projectLists: Array<Array<{ id: string; gitUrl: string }>>,
) {
  let call = 0;
  return {
    projects: {
      listProjects: () => {
        const projects = projectLists[Math.min(call, projectLists.length - 1)];
        call += 1;
        return Promise.resolve({
          data: (projects ?? []).map((project) => ({
            name: project.id,
            slug: project.id,
            ownerUsername: "acme",
            createdAt: "2026-01-01T00:00:00.000Z",
            ...project,
          })),
        });
      },
    },
  } as unknown as ReturnType<typeof createScarnClient>;
}

function fakePorts(
  overrides: {
    autocreate?: Partial<LinkProjectPorts["autocreate"]>;
    create?: Partial<LinkProjectPorts["create"]>;
  } = {},
): LinkProjectPorts {
  return {
    autocreate: {
      listRepos: () =>
        Promise.resolve({ status: "github-app-not-configured" } as const),
      refresh: () => Promise.resolve(undefined),
      confirm: () => Promise.resolve(false),
      create: () => Promise.resolve({ status: "failed", reason: "unused" }),
      writeConfig: () => Promise.resolve(),
      ...overrides.autocreate,
    },
    create: {
      confirm: () => Promise.resolve(false),
      create: () => Promise.resolve({ status: "failed", reason: "unused" }),
      writeConfig: () => Promise.resolve(),
      ...overrides.create,
    },
    handoff: {
      openBrowser: () => Promise.resolve(),
      startCheckTrigger: () => ({
        wait: () => Promise.resolve("enter" as const),
        close: () => {},
      }),
      now: () => 0,
    },
  };
}

describe("linkInitProject from a nested directory", () => {
  let repoRoot: string;
  let nested: string;
  let repo: ResolvedRepository;

  beforeEach(async () => {
    repoRoot = mkdtempSync(resolve(tmpdir(), "scarn-init-nested-"));
    execFileSync("git", ["-C", repoRoot, "init", "-b", "main"]);
    execFileSync("git", [
      "-C",
      repoRoot,
      "remote",
      "add",
      "origin",
      REMOTE_URL,
    ]);
    nested = join(repoRoot, "packages", "app");
    mkdirSync(nested, { recursive: true });
    repo = await resolveGitRepository(nested);
  });

  afterEach(() => {
    rmSync(repoRoot, { recursive: true, force: true });
  });

  test("writes the matched project's config at the repo root", async () => {
    const { reporter } = createRecorder();

    await linkInitProject({
      appUrl: "https://app.scarn.io",
      interactive: true,
      reporter,
      client: fakeClient([[{ id: "existing", gitUrl: REMOTE_URL }]]),
      repo,
      ports: fakePorts(),
    });

    expect(await readProjectConfig(repoRoot)).toEqual({
      project: "acme/existing",
    });
    expect(existsSync(join(nested, ".scarn"))).toBe(false);
  });

  test("writes the config at the repo root once the browser hand-off finds the project", async () => {
    const { reporter } = createRecorder();

    await linkInitProject({
      appUrl: "https://app.scarn.io",
      interactive: true,
      reporter,
      client: fakeClient([
        [],
        [],
        [
          {
            id: "created-in-browser",
            gitUrl: "https://github.com/acme/my-repo",
          },
        ],
      ]),
      repo,
      ports: fakePorts(),
    });

    expect(await readProjectConfig(repoRoot)).toEqual({
      project: "acme/created-in-browser",
    });
    expect(existsSync(join(nested, ".scarn"))).toBe(false);
  });
});

describe("linkInitProject creating the missing project", () => {
  let repoRoot: string;

  afterEach(() => {
    rmSync(repoRoot, { recursive: true, force: true });
  });

  async function repoWithRemote(remote: string): Promise<ResolvedRepository> {
    repoRoot = mkdtempSync(resolve(tmpdir(), "scarn-init-create-"));
    execFileSync("git", ["-C", repoRoot, "init", "-b", "main"]);
    execFileSync("git", ["-C", repoRoot, "remote", "add", "origin", remote]);
    return resolveGitRepository(repoRoot);
  }

  function recordingCreatePorts() {
    const calls: string[] = [];
    const ports = fakePorts({
      autocreate: {
        listRepos: () =>
          Promise.resolve({
            status: "ok",
            installations: [
              {
                installationId: "inst-1",
                repos: [{ id: 1, fullName: "acme/my-repo" }],
              },
            ],
          } as const),
        confirm: () => Promise.resolve(true),
        create: ({ installationId }) => {
          calls.push(`github-app:${installationId}`);
          return Promise.resolve({
            status: "created",
            project: {
              projectId: "p-gh",
              slug: "my-repo",
              ownerUsername: "acme",
              initialSyncFailed: false,
            },
          });
        },
        writeConfig: (project) => {
          calls.push(`write:${project}`);
          return Promise.resolve();
        },
      },
      create: {
        confirm: () => Promise.resolve(true),
        create: ({ name, gitUrl }) => {
          calls.push(`git-url:${name}:${gitUrl}`);
          return Promise.resolve({
            status: "created",
            project: { projectId: "p-1", slug: name, ownerUsername: "acme" },
          });
        },
        writeConfig: (project) => {
          calls.push(`write:${project}`);
          return Promise.resolve();
        },
      },
    });
    return { calls, ports };
  }

  test("a GitHub App repo is still created through the installation", async () => {
    const { reporter } = createRecorder();
    const { calls, ports } = recordingCreatePorts();

    await linkInitProject({
      appUrl: "https://app.scarn.io",
      interactive: true,
      reporter,
      client: fakeClient([[]]),
      repo: await repoWithRemote(REMOTE_URL),
      ports,
    });

    expect(calls).toEqual(["github-app:inst-1", "write:acme/my-repo"]);
  });

  test("a non-GitHub remote is created from its plain git URL", async () => {
    const { reporter } = createRecorder();
    const { calls, ports } = recordingCreatePorts();

    await linkInitProject({
      appUrl: "https://app.scarn.io",
      interactive: true,
      reporter,
      client: fakeClient([[]]),
      repo: await repoWithRemote("git@gitlab.com:acme/voc-viewer.git"),
      ports,
    });

    expect(calls).toEqual([
      "git-url:voc-viewer:git@gitlab.com:acme/voc-viewer.git",
      "write:acme/voc-viewer",
    ]);
  });

  test("a non-interactive terminal still hands off instead of creating", async () => {
    const { reporter } = createRecorder();
    const { calls, ports } = recordingCreatePorts();

    const repo = await repoWithRemote("git@gitlab.com:acme/voc-viewer.git");

    let failure = "";
    try {
      await linkInitProject({
        appUrl: "https://app.scarn.io",
        interactive: false,
        reporter,
        client: fakeClient([[]]),
        repo,
        ports,
      });
    } catch (error) {
      failure = String(error);
    }

    expect(failure).toMatch(/no interactive terminal/);
    expect(calls).toEqual([]);
  });

  test("a failed create falls back to the browser hand-off", async () => {
    const { reporter } = createRecorder();
    const opened: string[] = [];
    const ports = fakePorts({
      create: {
        confirm: () => Promise.resolve(true),
        create: () =>
          Promise.resolve({ status: "failed", reason: "HTTP 409: taken" }),
      },
    });
    ports.handoff.openBrowser = (url) => {
      opened.push(url);
      return Promise.resolve();
    };

    await linkInitProject({
      appUrl: "https://app.scarn.io",
      interactive: true,
      reporter,
      client: fakeClient([
        [],
        [],
        [
          {
            id: "made-in-browser",
            gitUrl: "git@gitlab.com:acme/voc-viewer.git",
          },
        ],
      ]),
      repo: await repoWithRemote("git@gitlab.com:acme/voc-viewer.git"),
      ports,
    });

    expect(opened).toHaveLength(1);
    expect(await readProjectConfig(repoRoot)).toEqual({
      project: "acme/made-in-browser",
    });
  });
});
