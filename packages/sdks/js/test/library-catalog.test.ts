/**
 * `@scarn/sdk/library`: every entry builds from its example options, keys
 * every step from the base key, and builds twice under different base keys
 * with no key in common. Validation against the server's validators lives
 * in core's `library-catalog.test.ts`.
 */
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { defineStep, toStepSpec } from "@scarn/sdk/steps";
import {
  buildLibraryEntry,
  defineLibraryEntry,
  libraryCatalog,
  libraryEntryRef,
  type LibraryBuild,
} from "@scarn/sdk/library";

function keysOf(build: LibraryBuild): string[] {
  return [
    ...build.steps.map((step) => step.key),
    ...(build.pipeline ? [build.pipeline.key] : []),
    ...(build.automation ? [build.automation.key] : []),
  ];
}

function buildError(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the build to throw");
}

describe("libraryCatalog", () => {
  test("lists every entry once, by ref", () => {
    expect(libraryCatalog.map(libraryEntryRef)).toEqual([
      "scarn/bug-repro",
      "scarn/error-root-cause",
      "scarn/ci-triage",
      "scarn/wayfinder",
      "scarn/web-repro-playwright",
      "scarn/jira-import",
      "scarn/github-import",
      "scarn/github-ci",
    ]);
  });

  test("tags the three builder starters", () => {
    expect(
      libraryCatalog
        .filter((entry) => entry.tags.includes("starter"))
        .map((entry) => entry.key),
    ).toEqual(["bug-repro", "error-root-cause", "ci-triage"]);
  });

  for (const entry of libraryCatalog) {
    describe(libraryEntryRef(entry), () => {
      test("its example options parse", () => {
        expect(
          entry.options.safeParse(entry.exampleOptions).error,
        ).toBeUndefined();
      });

      test("keys every step from the base key and the rest with it", () => {
        const build = buildLibraryEntry(entry, {
          options: entry.exampleOptions,
          baseKey: "acme",
        });
        expect(build.steps.length).toBeGreaterThan(0);
        for (const step of build.steps) {
          expect(step.key).toMatch(/^acme-[a-z0-9][a-z0-9-]*$/);
          expect(step.version).toBeUndefined();
        }
        expect(build.pipeline ?? build.automation).toBeDefined();
        if (build.pipeline) expect(build.pipeline.key).toBe("acme");
        if (build.automation) expect(build.automation.key).toBe("acme");
      });

      test("builds under its default base key", () => {
        const build = buildLibraryEntry(entry, {
          options: entry.exampleOptions,
        });
        for (const step of build.steps) {
          expect(step.key.startsWith(`${entry.defaultBaseKey}-`)).toBe(true);
        }
      });

      test("two base keys share no key", () => {
        const first = keysOf(
          buildLibraryEntry(entry, {
            options: entry.exampleOptions,
            baseKey: "first",
          }),
        );
        const second = new Set(
          keysOf(
            buildLibraryEntry(entry, {
              options: entry.exampleOptions,
              baseKey: "second",
            }),
          ),
        );
        expect(first.filter((key) => second.has(key))).toEqual([]);
      });

      test("every step its pipeline or automation names is one it brings", () => {
        const build = buildLibraryEntry(entry, {
          options: entry.exampleOptions,
        });
        const keys = new Set(build.steps.map((step) => step.key));
        for (const node of Object.values(
          build.pipeline?.document.nodes ?? {},
        )) {
          if (node.kind === "step") expect(keys.has(node.step)).toBe(true);
        }
        for (const rule of build.automation?.document.rules ?? []) {
          for (const route of rule.next.routes) {
            if (route.kind === "step") expect(keys.has(route.to)).toBe(true);
          }
        }
      });
    });
  }
});

describe("buildLibraryEntry", () => {
  const sample = defineLibraryEntry({
    publisher: "scarn",
    key: "sample",
    name: "Sample",
    pitch: "A sample.",
    descriptionMarkdown: "",
    tags: [],
    defaultBaseKey: "sample",
    options: z.object({ stepKey: z.string() }),
    exampleOptions: { stepKey: "x" },
    build: (options) => ({
      steps: [defineStep({ key: options.stepKey, name: "S", agentPrompt: "" })],
    }),
  });

  test("rejects a step not keyed from the base key", () => {
    expect(
      buildError(() =>
        buildLibraryEntry(sample, { options: { stepKey: "plan" } }),
      ),
    ).toContain('step "plan" isn\'t keyed from the base key');
  });

  test("rejects options the schema doesn't accept", () => {
    expect(
      buildError(() => buildLibraryEntry(sample, { options: {} })),
    ).toContain("options.stepKey");
  });

  test("rejects a base key that isn't a key", () => {
    expect(
      buildError(() =>
        buildLibraryEntry(sample, {
          options: { stepKey: "Bad-x" },
          baseKey: "Bad",
        }),
      ),
    ).toContain("the base key must match");
  });

  test("the import entries store a token by secret name", () => {
    const github = libraryCatalog.find(
      (entry) => entry.key === "github-import",
    );
    expect(github).toBeDefined();
    if (github === undefined) return;
    expect(
      github.options.safeParse({ repos: ["acme/web"], tokenSecret: "" })
        .success,
    ).toBe(false);
    const build = buildLibraryEntry(github, {
      options: github.exampleOptions,
    });
    expect(build.automation?.document.rules[0]?.event).toBe("schedule");
  });

  test("the import entries can use a key connection instead of a token secret", () => {
    const github = libraryCatalog.find(
      (entry) => entry.key === "github-import",
    );
    const jira = libraryCatalog.find((entry) => entry.key === "jira-import");
    if (github === undefined || jira === undefined) {
      throw new Error("expected the import entries");
    }
    expect(
      github.options.safeParse({
        repos: ["acme/web"],
        tokenSecret: "GITHUB_TOKEN",
        connection: "github-issues",
      }).success,
    ).toBe(false);
    expect(github.options.safeParse({ repos: ["acme/web"] }).success).toBe(
      false,
    );
    const builds = [
      buildLibraryEntry(github, {
        options: { repos: ["acme/web"], connection: "github-issues" },
      }),
      buildLibraryEntry(jira, {
        options: {
          site: "https://acme.atlassian.net",
          projectKeys: ["ABC"],
          auth: { type: "apiKey", connection: "atlassian-key" },
        },
      }),
    ];
    const text = JSON.stringify(
      builds.flatMap((build) => build.steps.map((step) => toStepSpec(step))),
    );
    expect(text).toContain('"connection":"github-issues"');
    expect(text).toContain('"connection":"atlassian-key"');
    expect(text).not.toContain("workerVars");
  });
});
