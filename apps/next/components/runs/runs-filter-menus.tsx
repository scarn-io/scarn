"use client";

/**
 * The Runs list header's facet menus: Started by, Pipeline, Step, Status,
 * Kind and Sort. Each lists its qualifier's values with the counts the API
 * gave for them (the whole query except that facet's own qualifier) and
 * links to the query with a value toggled.
 */

import { Box } from "@mui/material";
import {
  projectRunStatusValues,
  type ProjectRunType,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import {
  RUNS_QUERY_ME,
  RUNS_QUERY_SCHEDULED,
  runsQueryKeySpecOf,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";
import { RUN_STATUS_LABEL } from "./run-status";
import type { RunsCounts } from "./runs-api";
import { RunsFacetMenu, type RunsFacetOption } from "./runs-facet-menu";

/** An automation as the filters list it; `scope` drives the hint. */
export type RunsAutomation = {
  id: string;
  label: string;
  scope: "project" | "workItem";
};

export type RunsFilterMenusProps = {
  query: string;
  counts: RunsCounts | null;
  automations: readonly RunsAutomation[];
  /** The list URL showing `query`. */
  hrefOf: (query: string) => string;
};

const scopeHint = (scope: RunsAutomation["scope"]) =>
  scope === "project" ? "project" : "work item";

function startedByOptions(
  counts: RunsCounts | null,
  automations: readonly RunsAutomation[],
): RunsFacetOption[] {
  const entries = counts?.startedBy ?? [];
  const countOf = (filter: string) =>
    counts === null
      ? undefined
      : (entries.find((entry) => entry.filter === filter)?.count ?? 0);
  const automationOptions = new Map<string, RunsFacetOption>();
  for (const automation of automations) {
    automationOptions.set(automation.id, {
      value: automation.label,
      hint: scopeHint(automation.scope),
      count: countOf(automation.id),
      aliases: [automation.id],
    });
  }
  for (const entry of entries) {
    if (entry.filter === "me" || entry.filter === "scheduled") continue;
    if (automationOptions.has(entry.filter)) continue;
    automationOptions.set(entry.filter, {
      value: entry.label,
      hint: "automation",
      count: entry.count,
      aliases: [entry.filter],
    });
  }
  return [
    { value: RUNS_QUERY_ME, label: "You", count: countOf("me") },
    {
      value: RUNS_QUERY_SCHEDULED,
      label: "Scheduled",
      count: countOf("scheduled"),
    },
    ...automationOptions.values(),
    ...(counts?.startedByUsers ?? []).map((user) => ({
      value: user.label,
      hint: "person",
      count: user.count,
      aliases: [user.userId],
    })),
  ];
}

function whatRanOptions(
  counts: RunsCounts | null,
  kind: Exclude<ProjectRunType, "task">,
): RunsFacetOption[] {
  return (counts?.whatRan ?? []).flatMap((entry) =>
    entry.whatRan.kind === kind
      ? [
          {
            value: entry.whatRan.name,
            count: entry.count,
            aliases: [entry.filter],
          },
        ]
      : [],
  );
}

const statusOptions = (counts: RunsCounts | null): RunsFacetOption[] =>
  projectRunStatusValues.map((status) => ({
    value: status,
    label: RUN_STATUS_LABEL[status],
    count: counts?.statuses[status],
  }));

const kindOptions = (counts: RunsCounts | null): RunsFacetOption[] =>
  (runsQueryKeySpecOf("kind")?.values ?? []).map((option) => ({
    ...option,
    count:
      counts === null
        ? undefined
        : (counts.kinds.find((entry) => entry.label === option.value)?.count ??
          0),
  }));

const sortOptions = (): RunsFacetOption[] =>
  (runsQueryKeySpecOf("sort")?.values ?? []).map((option) => ({
    value: option.value,
    label: option.hint ?? option.value,
  }));

export function RunsFilterMenus({
  query,
  counts,
  automations,
  hrefOf,
}: RunsFilterMenusProps) {
  const menus: {
    label: string;
    qualifier: string;
    options: RunsFacetOption[];
  }[] = [
    {
      label: "Started by",
      qualifier: "by",
      options: startedByOptions(counts, automations),
    },
    {
      label: "Pipeline",
      qualifier: "pipeline",
      options: whatRanOptions(counts, "pipeline"),
    },
    {
      label: "Step",
      qualifier: "step",
      options: whatRanOptions(counts, "step"),
    },
    { label: "Status", qualifier: "status", options: statusOptions(counts) },
    { label: "Kind", qualifier: "kind", options: kindOptions(counts) },
    { label: "Sort", qualifier: "sort", options: sortOptions() },
  ];
  return (
    <Box
      data-testid="runs-facet-menus"
      sx={{ display: "flex", flexWrap: "wrap", mr: -1 }}
    >
      {menus.map((menu) => (
        <RunsFacetMenu
          key={menu.qualifier}
          label={menu.label}
          qualifier={menu.qualifier}
          query={query}
          options={menu.options}
          hrefOf={hrefOf}
        />
      ))}
    </Box>
  );
}
