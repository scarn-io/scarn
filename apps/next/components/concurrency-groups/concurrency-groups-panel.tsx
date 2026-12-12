"use client";

/**
 * The project's concurrency groups, every kind: name, kind, scope, limit,
 * the steps and schedules that use each, and how many Tasks hold and wait
 * for a place. Read-only; `scarn pipelines push` edits them.
 */

import {
  Alert,
  Card,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import type { ConcurrencyGroupContract } from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import { fetchProjectAutomations } from "@/app/(protected)/projects/_lib/project-work-items";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { PipelineEmptyState } from "@/components/pipelines/pipeline-execution-table/empty-state";
import {
  CONCURRENCY_GROUP_KIND_LABELS,
  concurrencyGroupLimitText,
  concurrencyGroupPerLabel,
} from "./concurrency-group-labels";

type PanelState =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      groups: ConcurrencyGroupContract[];
      /** Schedule ID → `automation · rule`. */
      scheduleNames: Map<string, string>;
    };

const KIND_ORDER: Record<ConcurrencyGroupContract["kind"], number> = {
  named: 0,
  step: 1,
  schedule: 2,
  event_rule: 3,
  chat: 4,
};

const byKindThenName = (
  a: ConcurrencyGroupContract,
  b: ConcurrencyGroupContract,
) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name);

async function fetchConcurrencyGroups(
  projectId: string,
): Promise<ConcurrencyGroupContract[]> {
  return await unwrapTreatyResponse(
    getBrowserScarnApiClient()
      .api.projects({ projectId: parseUuidV7(projectId) })
      ["concurrency-groups"].get({ query: { kind: "all" } }),
  );
}

async function fetchScheduleNames(
  projectId: string,
): Promise<Map<string, string>> {
  const automations = await fetchProjectAutomations(projectId).catch(() => []);
  return new Map(
    automations.flatMap((automation) =>
      automation.schedules.map((schedule) => [
        schedule.id,
        `${automation.key} · ${schedule.key}`,
      ]),
    ),
  );
}

function useConcurrencyGroups(projectId: string): PanelState {
  const [state, setState] = useState<PanelState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchConcurrencyGroups(projectId),
      fetchScheduleNames(projectId),
    ])
      .then(([groups, scheduleNames]) => {
        if (!cancelled) {
          setState({
            status: "ready",
            groups: [...groups].sort(byKindThenName),
            scheduleNames,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return state;
}

const chatConfigName = (source: string): string =>
  source === "project" ? "Chat defaults" : source;

function usedByText(
  group: ConcurrencyGroupContract,
  scheduleNames: Map<string, string>,
): string {
  const uses = [
    ...group.usedBy.stepKeys,
    ...group.usedBy.scheduleIds.map((id) => scheduleNames.get(id) ?? id),
    ...group.usedBy.eventRuleIds,
    ...group.usedBy.chatConfigs.map(chatConfigName),
  ];
  return uses.length > 0 ? uses.join(", ") : "—";
}

const groupName = (
  group: ConcurrencyGroupContract,
  scheduleNames: Map<string, string>,
): string =>
  group.kind === "schedule"
    ? (scheduleNames.get(group.name) ?? group.name)
    : group.kind === "chat"
      ? chatConfigName(group.name)
      : group.name;

export function ConcurrencyGroupsPanel({ projectId }: { projectId: string }) {
  const state = useConcurrencyGroups(projectId);

  if (state.status === "loading") {
    return (
      <PipelineEmptyState
        title="Loading concurrency groups"
        description="Reading the project's concurrency groups."
      />
    );
  }
  if (state.status === "error") {
    return (
      <Alert severity="error">Couldn&apos;t load concurrency groups.</Alert>
    );
  }
  if (state.groups.length === 0) {
    return (
      <PipelineEmptyState
        title="No concurrency groups"
        description="Steps, schedules, event rules and named groups that limit how many Tasks run at once show here. Push them with scarn pipelines push."
      />
    );
  }

  const { groups, scheduleNames } = state;
  return (
    <TableContainer component={Card} variant="outlined">
      <Table size="small" aria-label="Concurrency groups">
        <TableHead>
          <TableRow>
            <TableCell>Name</TableCell>
            <TableCell>Kind</TableCell>
            <TableCell>Scope</TableCell>
            <TableCell>Limit</TableCell>
            <TableCell>Used by</TableCell>
            <TableCell align="right">Live</TableCell>
            <TableCell align="right">Waiting</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {groups.map((group) => (
            <TableRow
              key={group.id}
              aria-label={`Concurrency group ${groupName(group, scheduleNames)}`}
            >
              <TableCell>
                <Typography variant="body2" fontFamily="monospace">
                  {groupName(group, scheduleNames)}
                </Typography>
                {group.description ? (
                  <Typography variant="caption" color="text.secondary">
                    {group.description}
                  </Typography>
                ) : null}
              </TableCell>
              <TableCell>{CONCURRENCY_GROUP_KIND_LABELS[group.kind]}</TableCell>
              <TableCell>{concurrencyGroupPerLabel(group.per)}</TableCell>
              <TableCell>{concurrencyGroupLimitText(group)}</TableCell>
              <TableCell sx={{ overflowWrap: "anywhere" }}>
                {usedByText(group, scheduleNames)}
              </TableCell>
              <TableCell align="right">{group.liveTasks}</TableCell>
              <TableCell align="right">{group.waitingTasks}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
