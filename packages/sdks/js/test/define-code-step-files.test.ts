import { GRANT } from "../src/brands";
import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";
import {
  defineCodeStep,
  defineStep,
  Features,
  failStep,
  FilesError,
  type CodeStepContext,
  type FeatureGrants,
  type FilesDeleter,
  type FilesReader,
  type FilesWriter,
  type ProjectFile,
} from "../src/steps";
import { createFakeFiles, createFakeRun } from "../src/testing";
import { filesPrompt } from "../src/steps/files-features";
import { stepSpecToUpsertBody } from "../src/steps/step-spec-body";

const reportFeatures = [
  Features.files.read({ path: "/inputs/customers" }),
  Features.files.write({ path: "/reports/weekly", overwrite: true }),
] as const;

const runnerContext = {
  artifactsDir: "/tmp",
  fail: failStep,
  run: createFakeRun(),
};

describe("Features.files", () => {
  test("read, write and delete carry a files grant on their folder", () => {
    expect(Features.files.read({ path: "/inputs" })[GRANT]).toEqual({
      resource: "files",
      action: "read",
      path: "/inputs",
    });
    expect(Features.files.write({ path: "/reports" })[GRANT]).toEqual({
      resource: "files",
      action: "write",
      path: "/reports",
    });
    expect(
      Features.files.write({ path: "/reports", overwrite: true })[GRANT],
    ).toEqual({
      resource: "files",
      action: "write",
      path: "/reports",
      overwrite: true,
    });
    expect(Features.files.delete({ path: "/" })[GRANT]).toEqual({
      resource: "files",
      action: "delete",
      path: "/",
    });
  });

  test("rejects a path that isn't a folder outside /runs", () => {
    for (const path of [
      "",
      "reports",
      "/reports/",
      "/a/../b",
      "/runs",
      "/runs/x",
    ]) {
      expect(() => Features.files.read({ path })).toThrow(
        "a files grant's path is '/' or a folder path",
      );
    }
  });
});

describe("filesPrompt", () => {
  test("is null without files grants", () => {
    expect(filesPrompt([])).toBeNull();
  });

  test("names only the read tools for read grants", () => {
    const prompt = filesPrompt([
      { resource: "files", action: "read", path: "/inputs" },
    ]);
    expect(prompt).toBe(
      [
        "## Project files",
        "",
        "You may use the project's Files under these folders, each with everything below it:",
        "- Read project files under `/inputs`.",
        "",
        "Use `scarn-files-list` and `scarn-files-read` to read them, and `scarn-files-download` to copy a file into your worktree for shell tools.",
      ].join("\n"),
    );
  });

  test("a create-only write names the write tool, not ifRevision", () => {
    const prompt = filesPrompt([
      { resource: "files", action: "write", path: "/reports" },
    ]);
    expect(prompt).toContain("Use `scarn-files-write` to write a file.");
    expect(prompt).not.toContain("ifRevision");
    expect(prompt).not.toContain("scarn-files-delete");
    expect(prompt).toContain("A write is kept at once");
  });

  test("overwrite asks for ifRevision; delete names move and delete", () => {
    const overwrite = filesPrompt([
      { resource: "files", action: "write", path: "/reports", overwrite: true },
    ]);
    expect(overwrite).toContain("`ifRevision`");
    expect(overwrite).not.toContain("scarn-files-move");
    const del = filesPrompt([
      { resource: "files", action: "delete", path: "/" },
    ]);
    expect(del).toContain("`ifRevision`");
    expect(del).toContain("`scarn-files-move` and `scarn-files-delete`");
    expect(del).toContain(
      "- Read, write, replace, move and delete project files under `/`.",
    );
  });
});

describe("defineCodeStep with files features", () => {
  test("pushes each files grant beside other grants", () => {
    const step = defineCodeStep({
      key: "weekly-report",
      name: "Weekly report",
      features: [
        Features.workItems.read({ scope: "project" }),
        Features.store.read({ namespace: "digest" }),
        ...reportFeatures,
      ],
      fn: () => ({}),
    });
    expect(step.grants).toEqual([
      { resource: "workItem", action: "read", scope: "project" },
      { resource: "store", action: "read", namespace: "digest" },
      { resource: "files", action: "read", path: "/inputs/customers" },
      {
        resource: "files",
        action: "write",
        path: "/reports/weekly",
        overwrite: true,
      },
    ]);
  });

  test("rejects the same files grant twice", () => {
    expect(() =>
      defineCodeStep({
        key: "repeat",
        name: "Repeat",
        features: [
          Features.files.read({ path: "/inputs" }),
          Features.files.read({ path: "/inputs" }),
        ],
        fn: () => ({}),
      }),
    ).toThrow("more than one Features.files.read");
  });

  test("defineStep accepts files grants without a prompt section", () => {
    const step = defineStep({
      key: "agent",
      name: "Agent",
      agentPrompt: "Do it.",
      features: [
        Features.files.read({ path: "/inputs" }),
        Features.files.write({ path: "/reports", overwrite: true }),
      ],
    });
    expect(step.grants).toEqual([
      { resource: "files", action: "read", path: "/inputs" },
      { resource: "files", action: "write", path: "/reports", overwrite: true },
    ]);
    expect(step.prompt).toBe("Do it.");
  });

  test("saveOutputs is carried on the spec and its upsert body", () => {
    const rule = { from: "report/**", to: "/reports/weekly" };
    for (const step of [
      defineCodeStep({
        key: "report",
        name: "Report",
        features: [
          Features.files.write({ path: "/reports" }),
          Features.files.saveOutputs(rule),
        ],
        fn: () => ({}),
      }),
      defineStep({
        key: "agent-report",
        name: "Agent report",
        agentPrompt: "Write the report.",
        features: [
          Features.files.delete({ path: "/" }),
          Features.files.saveOutputs(rule),
        ],
      }),
    ]) {
      expect(step.saveOutputs).toEqual([rule]);
      expect(stepSpecToUpsertBody(step).saveOutputs).toEqual([rule]);
    }
  });

  test("a step without saveOutputs sends none", () => {
    const step = defineCodeStep({
      key: "plain",
      name: "Plain",
      features: [Features.files.write({ path: "/reports" })],
      fn: () => ({}),
    });
    expect(step.saveOutputs).toBeUndefined();
    expect(stepSpecToUpsertBody(step).saveOutputs).toBeUndefined();
  });

  test("saveOutputs needs a write grant covering its folder", () => {
    for (const features of [
      [Features.files.saveOutputs({ from: "**", to: "/reports" })],
      [
        Features.files.read({ path: "/" }),
        Features.files.write({ path: "/reports/weekly" }),
        Features.files.saveOutputs({ from: "**", to: "/reports" }),
      ],
    ]) {
      expect(() =>
        defineCodeStep({
          key: "ungranted",
          name: "Ungranted",
          features,
          fn: () => ({}),
        }),
      ).toThrow('needs a files write grant covering "/reports"');
    }
  });

  test("saveOutputs rejects a from that isn't a relative glob, or a to that isn't a folder", () => {
    for (const rule of [
      { from: "/report/**", to: "/reports" },
      { from: "", to: "/reports" },
      { from: "a/../b", to: "/reports" },
      { from: "**", to: "/runs/x" },
      { from: "**", to: "reports" },
      { from: "**", to: "/reports/" },
    ]) {
      expect(() => Features.files.saveOutputs(rule)).toThrow(
        "Features.files.saveOutputs",
      );
    }
  });

  test("defineStep still rejects store grants", () => {
    expect(() =>
      defineStep({
        key: "agent",
        name: "Agent",
        agentPrompt: "Do it.",
        features: [Features.store.read({ namespace: "digest" })],
      }),
    ).toThrow("is for code steps only");
  });

  test("the entrypoint adds files to the runner's context", async () => {
    let seen: unknown;
    const step = defineCodeStep({
      key: "peek",
      name: "Peek",
      features: [Features.files.write({ path: "/reports" })],
      fn: (_input, context) => {
        seen = context;
        return {};
      },
    });
    await step.entrypoint?.fn(undefined, runnerContext);
    expect(Object.keys((seen as { files: object }).files).sort()).toEqual([
      "list",
      "read",
      "readJson",
      "readText",
      "stat",
      "write",
    ]);
  });

  test("outside a run, a files call throws FILES_UNAVAILABLE", async () => {
    let caught: unknown;
    const step = defineCodeStep({
      key: "outside",
      name: "Outside",
      features: [Features.files.read({ path: "/inputs" })],
      fn: async (_input, { files }) => {
        try {
          await files.read("/inputs/a.json");
        } catch (error) {
          caught = error;
        }
        return {};
      },
    });
    await step.entrypoint?.fn(undefined, runnerContext);
    expect(caught).toBeInstanceOf(FilesError);
    expect((caught as FilesError).code).toBe("FILES_UNAVAILABLE");
  });
});

describe("context.files types", () => {
  test("read gives the reads only", () => {
    defineCodeStep({
      key: "read",
      name: "Read",
      features: [Features.files.read({ path: "/inputs" })],
      fn: async (_input, { files }) => {
        expectTypeOf(files).toEqualTypeOf<FilesReader>();
        expectTypeOf(
          await files.stat("/inputs/a"),
        ).toEqualTypeOf<ProjectFile | null>();
        expectTypeOf(await files.read("/inputs/a")).toEqualTypeOf<Uint8Array>();
        expectTypeOf(
          await files.readJson("/inputs/a", z.object({ n: z.number() })),
        ).toEqualTypeOf<{ n: number }>();
        // @ts-expect-error write needs a write grant
        void files.write;
        // @ts-expect-error delete needs a delete grant
        void files.delete;
        // @ts-expect-error move needs a delete grant
        void files.move;
        return {};
      },
    });
  });

  test("write adds write; delete adds delete and move", () => {
    defineCodeStep({
      key: "write",
      name: "Write",
      features: [...reportFeatures],
      fn: (_input, { files }) => {
        expectTypeOf(files).toEqualTypeOf<FilesWriter>();
        // @ts-expect-error delete needs a delete grant
        void files.delete;
        return {};
      },
    });
    defineCodeStep({
      key: "delete",
      name: "Delete",
      features: [
        Features.files.read({ path: "/inputs" }),
        Features.files.delete({ path: "/reports" }),
      ],
      fn: (_input, { files }) => {
        expectTypeOf(files).toEqualTypeOf<FilesDeleter>();
        return {};
      },
    });
  });

  test("no files grant, no files", () => {
    defineCodeStep({
      key: "none",
      name: "None",
      features: [Features.store.read({ namespace: "digest" })],
      fn: (_input, context) => {
        // @ts-expect-error no files grants, no files
        void context.files;
        return {};
      },
    });
  });

  test("a step's fn runs against the fake", async () => {
    type Context = CodeStepContext<
      Record<never, never>,
      never,
      FeatureGrants<typeof reportFeatures>
    >;
    const weeklyReport = async (
      _input: Record<string, never>,
      { files }: Context,
    ) => {
      const accounts = await files.readJson(
        "/inputs/customers/accounts.json",
        z.array(z.string()),
      );
      const html = `<ul>${accounts.map((name) => `<li>${name}</li>`).join("")}</ul>`;
      await files.write("/reports/weekly/2026-W51.html", html, {
        contentType: "text/html",
      });
      const latest = await files.write("/reports/weekly/latest.html", html);
      return { accounts: accounts.length, revision: latest.revision };
    };
    defineCodeStep({
      key: "weekly-report",
      name: "Weekly report",
      features: [...reportFeatures],
      inputSchema: z.object({}).strict(),
      fn: weeklyReport,
    });

    const files = createFakeFiles(reportFeatures, {
      files: [
        {
          path: "/inputs/customers/accounts.json",
          data: JSON.stringify(["Acme", "Globex"]),
        },
      ],
    });
    const context: Context = { ...runnerContext, files };
    expect(await weeklyReport({}, context)).toEqual({
      accounts: 2,
      revision: 1,
    });
    expect(await weeklyReport({}, context)).toEqual({
      accounts: 2,
      revision: 2,
    });
    expect(files.text("/reports/weekly/latest.html")).toBe(
      "<ul><li>Acme</li><li>Globex</li></ul>",
    );
  });
});
