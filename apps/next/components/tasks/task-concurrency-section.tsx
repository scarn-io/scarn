"use client";

/**
 * For a Task waiting for a concurrency slot: the concurrency groups that are
 * full and the Tasks holding them. Reads the Task's groups again each time
 * the Task page polls the Task.
 */

import { Link as MuiLink, Stack, Typography } from "@mui/material";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { TaskConcurrencyGroupContract } from "@scarn/core/tasks/task/contracts/task-concurrency-group-contracts";
import {
  CONCURRENCY_GROUP_KIND_LABELS,
  concurrencyGroupLimitText,
} from "@/components/concurrency-groups/concurrency-group-labels";
import { useProjectPath } from "@/components/project-route-context";
import {
  fetchTaskConcurrencyGroups,
  type TaskDetail,
  type TaskSummary,
} from "./task-api";
import { TASK_STATUS_LABELS } from "./task-labels";

type GroupsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; groups: TaskConcurrencyGroupContract[] };

/**
 * The Task's concurrency groups, read again whenever `task` changes (the
 * Task page and the Tasks tab hand in a new object on each poll).
 */
export function useTaskConcurrencyGroups(
  task: Pick<TaskSummary, "id" | "projectId">,
): GroupsState {
  const [state, setState] = useState<GroupsState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    fetchTaskConcurrencyGroups(task.projectId, task.id)
      .then((groups) => {
        if (!cancelled) setState({ status: "ready", groups });
      })
      .catch(() => {
        if (!cancelled) {
          setState((prev) =>
            prev.status === "ready" ? prev : { status: "error" },
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [task]);

  return state;
}

function FullGroup({ group }: { group: TaskConcurrencyGroupContract }) {
  const projectPath = useProjectPath();
  return (
    <Stack spacing={0.5} data-testid="task-full-concurrency-group">
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
        <strong>{group.name}</strong>{" "}
        <Typography component="span" variant="body2" color="text.secondary">
          · {CONCURRENCY_GROUP_KIND_LABELS[group.kind]} group,{" "}
          {group.scope === null ? "project" : "this work item"},{" "}
          {concurrencyGroupLimitText(group)}
        </Typography>
      </Typography>
      {group.heldBy.length > 0 ? (
        <Stack component="ul" spacing={0.25} sx={{ m: 0, pl: 2 }}>
          {group.heldBy.map((holder) => (
            <Typography component="li" variant="body2" key={holder.id}>
              <MuiLink
                component={Link}
                href={projectPath("runs", "tasks", holder.id)}
                underline="hover"
                sx={{ overflowWrap: "anywhere" }}
              >
                {holder.name ?? "Task"}
              </MuiLink>{" "}
              <Typography
                component="span"
                variant="body2"
                color="text.secondary"
              >
                · {TASK_STATUS_LABELS[holder.status]}
              </Typography>
            </Typography>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

function TaskConcurrencyGroups({ task }: { task: TaskDetail }) {
  const state = useTaskConcurrencyGroups(task);
  if (state.status === "loading") return null;
  if (state.status === "error") {
    return (
      <Typography variant="body2" color="text.secondary">
        Couldn&apos;t load its concurrency groups.
      </Typography>
    );
  }
  const full = state.groups.filter((group) => group.full);
  if (full.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        Its concurrency groups have room; it will start shortly.
      </Typography>
    );
  }
  return (
    <>
      <Typography variant="body2" color="text.secondary">
        Will start when every group below has room.
      </Typography>
      {full.map((group) => (
        <FullGroup key={group.groupId} group={group} />
      ))}
    </>
  );
}

/** A Tasks-tab row's note: which full groups it waits on, by name. */
export function TaskConcurrencyNote({ task }: { task: TaskSummary }) {
  const state = useTaskConcurrencyGroups(task);
  const fullNames =
    state.status === "ready"
      ? state.groups.filter((group) => group.full).map((group) => group.name)
      : [];
  return (
    <Typography variant="caption" color="text.secondary">
      {fullNames.length > 0
        ? `Will start when ${fullNames.join(", ")} ${fullNames.length === 1 ? "has" : "have"} room`
        : "Will start when its concurrency groups have room"}
    </Typography>
  );
}

/** Nothing unless the Task is waiting for a concurrency slot. */
export function TaskConcurrencySection({ task }: { task: TaskDetail }) {
  if (task.status !== "waiting_for_concurrency_slot") return null;
  return (
    <Stack spacing={1} aria-label="Waiting for" component="section">
      <Typography
        component="h2"
        variant="body2"
        sx={{ fontWeight: 600, color: "text.secondary" }}
      >
        Waiting for a concurrency slot
      </Typography>
      <TaskConcurrencyGroups task={task} />
    </Stack>
  );
}
