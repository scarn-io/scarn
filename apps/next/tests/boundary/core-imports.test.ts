import path from "node:path";
import { Glob } from "bun";
import { describe, expect, test } from "bun:test";

/**
 * The web app reads core only through its portable `contracts/` files
 * (packages/core/tests/boundary/unit/contracts-portable.test.ts keeps those
 * free of server code). This scans every core import in `apps/next`, and the
 * re-exports in `apps/api/src/frontend-contracts.ts` that the app reads core
 * through, type-only imports included, and fails on one outside
 * `contracts/` that isn't allowlisted below.
 *
 * The allowlist only shrinks: to use something from `domain/`, move it (or
 * the part the app needs) into the aggregate's `contracts/`. A listed path
 * nothing imports any more fails too, so delete its line when you move it.
 */

const REPO_ROOT = path.resolve(import.meta.dir, "../../../..");

const ALLOWLIST: Record<string, string> = {
  "@scarn/core/conversations/chat-config/domain/chat-config":
    "PersonChatChoice type for the chat composer.",
  "@scarn/core/conversations/conversation/domain/agent-message-body":
    "Agent message cut-off rule and suffix shown in threads.",
  "@scarn/core/conversations/conversation/domain/conversation-message-entity":
    "Message and quote length limits for the composer.",
  "@scarn/core/conversations/conversation/domain/repo-conversation-state":
    "Repo conversation states and preview lengths.",
  "@scarn/core/demo-project/demo-account":
    "Demo account username and project slug.",
  "@scarn/core/lib/assert-never": "Exhaustiveness helper.",
  "@scarn/core/pipeline-definitions/library/domain/library-bundle":
    "defaultLibraryBundle in builder tests and fixtures.",
  "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity":
    "StepDefinitionKind type.",
  "@scarn/core/pipeline-executions/pipeline-run/domain/pipeline-run-entity":
    "PipelineRunStatus type.",
  "@scarn/core/projects/project/domain/project-permission-labels":
    "Permission labels for project settings.",
  "@scarn/core/projects/project/domain/project-role":
    "Project roles for membership settings.",
  "@scarn/core/tasks/artifact-share/domain/artifact-share":
    "Artifact share status types.",
  "@scarn/core/tasks/task-artifact/domain/artifact-bundle":
    "ArtifactBundleStatus type.",
  "@scarn/core/tasks/task/domain/grants":
    "Grant type and helpers for the grant request UI.",
  "@scarn/core/work-items/work-item-comment/domain/work-item-comment-id":
    "Work item comment ID parser.",
  "@scarn/core/work-items/work-item/domain/child-work-item-status":
    "Child work item statuses.",
  "@scarn/core/work-items/work-item/domain/work-item-id":
    "Work item ID parser and factory.",
};

const SCANNED = [
  { cwd: path.join(REPO_ROOT, "apps/next"), glob: "**/*.{ts,tsx}" },
  { cwd: path.join(REPO_ROOT, "apps/api/src"), glob: "frontend-contracts.ts" },
];
const EXCLUDED_SEGMENTS = new Set(["node_modules", ".next"]);
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /^\s*\/\/.*$/gm;
const CORE_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](@scarn\/core(?:\/[^"']*)?)["']/g;
const PORTABLE = /^@scarn\/core\/.+\/contracts\/[^/]+$/;

const scanCoreImports = async () => {
  const importers = new Map<string, string[]>();
  for (const { cwd, glob } of SCANNED) {
    for await (const file of new Glob(glob).scan({ cwd })) {
      if (file.split("/").some((segment) => EXCLUDED_SEGMENTS.has(segment))) {
        continue;
      }
      const absolute = path.join(cwd, file);
      const code = (await Bun.file(absolute).text())
        .replace(BLOCK_COMMENT, "")
        .replace(LINE_COMMENT, "");
      for (const [, specifier] of code.matchAll(CORE_SPECIFIER)) {
        if (specifier === undefined) continue;
        const files = importers.get(specifier) ?? [];
        files.push(path.relative(REPO_ROOT, absolute));
        importers.set(specifier, files);
      }
    }
  }
  return importers;
};

describe("apps/next core imports", () => {
  test("come from contracts/ or the allowlist, and the allowlist has no stale entries", async () => {
    const importers = await scanCoreImports();
    expect(importers.size).toBeGreaterThan(0);

    const outsideContracts = [...importers]
      .filter(([specifier]) => !PORTABLE.test(specifier))
      .filter(([specifier]) => !(specifier in ALLOWLIST))
      .map(
        ([specifier, files]) =>
          `${specifier}\n  imported by ${files.sort().join("\n  imported by ")}`,
      );
    expect(
      outsideContracts,
      `Import these from a contracts/ file instead:\n\n${outsideContracts.join("\n\n")}`,
    ).toEqual([]);

    const stale = Object.keys(ALLOWLIST).filter(
      (specifier) => !importers.has(specifier),
    );
    expect(
      stale,
      `Nothing imports these any more; remove them from ALLOWLIST:\n${stale.join("\n")}`,
    ).toEqual([]);
  });
});
