import { mock } from "bun:test";
import type { EnvironmentOverviewContract } from "@scarn/core/pipeline-definitions/environment/contracts/environment-contracts";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";

type PushOptions = { scroll?: boolean };

/** Every `router.push` call, in order. */
export const routerPushes: [string, PushOptions | undefined][] = [];

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string, options?: PushOptions) => {
      routerPushes.push([href, options]);
    },
  }),
}));

export const basePath = "/alice/project-1/environments";
export const pipelinesPath = "/alice/project-1/pipelines";
export const REVIEW_PIPELINE_ID = "019e9a92-b432-73e8-9341-3519156fa903";

export const environment = (
  overrides: Partial<EnvironmentOverviewContract> = {},
): EnvironmentOverviewContract => ({
  id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa901"),
  projectId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa900"),
  name: "review",
  description: "Shared review tools",
  latestVersion: 3,
  updatedBy: {
    userId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa902"),
    username: "alice",
  },
  updatedAt: "2026-12-20T10:00:00.000Z",
  content: { runtime: { kind: "managed", id: "bun1" } },
  assignedTo: [
    {
      stepKey: "code-review",
      stepKind: "code",
      pipelines: [{ id: parseUuidV7(REVIEW_PIPELINE_ID), name: "Review" }],
    },
    { stepKey: "lint", stepKind: "code", pipelines: [] },
  ],
  chatDefaults: false,
  stats: { runningNow: 2, runs7d: 41, p50StartMs: 65_000, startSamples: 30 },
  ...overrides,
});

/** An element's visible text, without the `<style>` tags Emotion inlines in tests. */
export const visibleText = (element: Element) => {
  const copy = element.cloneNode(true) as Element;
  for (const style of copy.querySelectorAll("style")) style.remove();
  return copy.textContent;
};
