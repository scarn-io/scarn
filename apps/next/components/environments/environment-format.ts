/**
 * Pure formatters for the Environments page: how a runtime, a start time and
 * a step count read in the list.
 */

import type { EnvironmentOverviewContract } from "@scarn/core/pipeline-definitions/environment/contracts/environment-contracts";

/** The query parameter naming the environment whose details are open. */
export const ENVIRONMENT_QUERY_PARAM = "environment";

type EnvironmentRuntime = EnvironmentOverviewContract["content"]["runtime"];

export type RuntimeLabel = {
  /** The runtime's kind as a person reads it, e.g. "Managed". */
  kind: string;
  /** What the runtime runs, e.g. the image ref or managed runtime id. */
  detail: string;
  /** Whether `detail` is an identifier best shown in monospace. */
  mono: boolean;
};

export function runtimeLabel(runtime: EnvironmentRuntime): RuntimeLabel {
  if (!runtime) {
    return { kind: "Default", detail: "Repo default", mono: false };
  }
  switch (runtime.kind) {
    case "image":
      return { kind: "Image", detail: runtime.ref, mono: true };
    case "managed":
      return { kind: "Managed", detail: runtime.id, mono: true };
    case "devcontainer":
      return runtime.config
        ? { kind: "Devcontainer", detail: runtime.config, mono: true }
        : { kind: "Devcontainer", detail: "Repo devcontainer", mono: false };
    case "host":
      return { kind: "Host", detail: "Host", mono: false };
  }
}

/** A median start time: "—" without enough samples, else "850ms", "42s", "1m 05s" or "1h 02m". */
export function formatStartDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${String(Math.round(ms))}ms`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${String(totalSeconds)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return `${String(minutes)}m ${String(seconds).padStart(2, "0")}s`;
  }
  const hours = Math.floor(minutes / 60);
  return `${String(hours)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatStepCount(count: number): string {
  return count === 1 ? "1 step" : `${String(count)} steps`;
}

export function formatRunningNow(count: number): string {
  return count > 0 ? `${String(count)} running` : "None";
}
