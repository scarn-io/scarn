// Offline validation of a batch of step definitions.
//
// These are the mistakes the type system cannot catch — either because the
// definition file was written in JS, generated, or hand-edited, or because the
// fact being checked spans two steps (an artifact marker naming another
// step's result). Everything here is pure: no network, no token, no server.
// `pushFromDirectory` runs it before it mutates anything.

import type { StepDefinitionSpec } from "../steps/define-step";
import { checkArtifactFields } from "./validate-artifacts";
import { checkArtifactMarkers } from "./validate-artifact-markers";
import { checkEnv } from "./validate-env";
import { checkMcpToolSteps } from "./validate-mcp-tool";
import { checkRepo } from "./validate-repo";
import { checkRuntime } from "./validate-runtime";
import { listPaths, type DefinitionValidationIssue } from "./validation-issue";

// ─── Health checks reference declared MCP servers ───
//
// Whether `tool` was double-qualified with the server key can't be decided
// offline (some servers' tool names legitimately start with it), so the
// worker offers that hint only when the check actually fails at run time.

function checkHealthChecks(
  steps: readonly StepDefinitionSpec[],
): DefinitionValidationIssue[] {
  const issues: DefinitionValidationIssue[] = [];

  for (const step of steps) {
    const checks = step.healthChecksJson ?? [];
    if (checks.length === 0) continue;

    const mcpServerKeys = Object.keys(step.opencodeMcpJson ?? {});
    const mcpServerKeySet = new Set(mcpServerKeys);

    checks.forEach((check, index) => {
      // A cli check has no `tool`/`mcp` to validate against — Zod already
      // enforces a non-empty `command` at the schema layer for real
      // pushes, so there is nothing left for this check to do. Its label
      // (were it needed for a future message here) would read
      // `check.name ?? check.command.join(" ")`, mirroring the same
      // "joined command stands in for the tool id" convention used by
      // `resolveHealthCheckToolId` (`packages/worker`) and the dry-run
      // reporter, for consistency — though this file has no direct
      // dependency on either.
      if (check.kind === "cli") {
        if (step.kind === "code") {
          issues.push({
            check: "health-check-code-step",
            severity: "error",
            message: `Step "${step.key}" health check #${String(index + 1)} ("${check.name ?? check.command.join(" ")}") is a cli check, but a code step runs only its MCP servers' tool checks. Declare checks on the connector with defineConnector({ healthChecks }).`,
          });
        }
        return;
      }

      const label = check.name ?? check.tool;
      const where = `Step "${step.key}" health check #${String(index + 1)} ("${label}")`;

      if (!check.mcp) {
        if (step.kind === "code") {
          issues.push({
            check: "health-check-code-step",
            severity: "error",
            message: `${where} names no MCP server, but a code step has no plugin or built-in tools to check. Declare checks on the connector with defineConnector({ healthChecks }).`,
          });
        }
        return;
      }

      if (!mcpServerKeySet.has(check.mcp)) {
        issues.push({
          check: "health-check-mcp-server",
          severity: "error",
          message:
            `${where} names MCP server "${check.mcp}", but the step mounts no ` +
            `such connector. Mounted connectors: ${mcpServerKeys.length > 0 ? listPaths([...mcpServerKeys].sort()) : "(none)"}.`,
        });
      }
    });
  }

  return issues;
}

// ─── Entry points ─────────────────────────────────────────────────────────────

/**
 * Runs every offline check over a batch of step definitions and returns the
 * issues found, in check order. An empty array means the batch is clean.
 */
export function validateDefinitionSpecs(
  steps: readonly StepDefinitionSpec[],
): DefinitionValidationIssue[] {
  const stepsByKey = new Map<string, StepDefinitionSpec[]>();
  for (const step of steps) {
    const existing = stepsByKey.get(step.key);
    if (existing) existing.push(step);
    else stepsByKey.set(step.key, [step]);
  }

  return [
    ...checkArtifactFields(steps),
    ...checkArtifactMarkers(steps, stepsByKey),
    ...checkHealthChecks(steps),
    ...checkMcpToolSteps(steps),
    ...checkEnv(steps),
    ...checkRuntime(steps),
    ...checkRepo(steps),
  ];
}

/**
 * `validateDefinitionSpecs`, but throws a single aggregated error.
 *
 * Only counts and lists `severity: "error"` issues — `"warning"`-tier issues
 * (an embed marker no platform can embed) never block a push and are dropped
 * here. They're still present in `validateDefinitionSpecs`'s own return value
 * for any caller that wants to surface them.
 */
export function assertValidDefinitionSpecs(
  steps: readonly StepDefinitionSpec[],
): void {
  const issues = validateDefinitionSpecs(steps).filter(
    (issue) => issue.severity === "error",
  );
  if (issues.length === 0) return;

  const header =
    issues.length === 1
      ? "Definition validation failed:"
      : `Definition validation failed with ${String(issues.length)} problems:`;
  throw new Error(
    [header, ...issues.map((issue) => `  • ${issue.message}`)].join("\n"),
  );
}
