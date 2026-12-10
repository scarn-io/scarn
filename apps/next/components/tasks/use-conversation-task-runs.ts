"use client";

import { useEffect, useState } from "react";
import type {
  ConversationContract,
  TaskRunSummaryContract,
} from "@scarn/api/frontend-contracts";
import { fetchTaskRuns } from "./task-api";

const NO_RUNS: ReadonlyMap<string, readonly TaskRunSummaryContract[]> =
  new Map();

/**
 * The runs of every Task in `conversation` other than the page's own, by
 * Task id. Reads them again whenever the conversation moves on (a Task's
 * status, its status or its messages change); a Task whose read fails is
 * left out until the next read.
 */
export function useConversationTaskRuns(
  conversation: ConversationContract | null,
  pageTaskId: string,
): ReadonlyMap<string, readonly TaskRunSummaryContract[]> {
  const otherIds = (conversation?.tasks ?? [])
    .map((task) => task.id)
    .filter((id) => id !== pageTaskId);
  const refreshKey = conversation
    ? [
        conversation.status,
        conversation.messages.length,
        ...(conversation.tasks ?? []).map(
          (task) => `${task.id}:${task.status}`,
        ),
      ].join("|")
    : "";
  const idsKey = otherIds.join(",");
  const [loaded, setLoaded] = useState<{
    key: string;
    runs: ReadonlyMap<string, readonly TaskRunSummaryContract[]>;
  }>({ key: "", runs: NO_RUNS });

  useEffect(() => {
    if (idsKey === "") return;
    let cancelled = false;
    const load = async () => {
      const ids = idsKey.split(",");
      const results = await Promise.allSettled(ids.map(fetchTaskRuns));
      if (cancelled) return;
      const runs = new Map<string, readonly TaskRunSummaryContract[]>();
      results.forEach((result, index) => {
        const id = ids[index];
        if (id !== undefined && result.status === "fulfilled") {
          runs.set(id, result.value);
        }
      });
      setLoaded({ key: idsKey, runs });
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [idsKey, refreshKey]);

  return idsKey === "" || loaded.key !== idsKey ? NO_RUNS : loaded.runs;
}
