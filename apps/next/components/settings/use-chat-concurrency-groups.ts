"use client";

import { useEffect, useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";

export type ChatConcurrencyGroup = {
  key: string;
  max: number | null;
  waiting: number | null;
};

const NO_GROUPS: ChatConcurrencyGroup[] = [];

/**
 * The project's named concurrency groups a chat can join: `per: project`
 * only, since a chat has no work item. Empty while loading or on failure.
 */
export function useChatConcurrencyGroups(
  projectId: string,
): ChatConcurrencyGroup[] {
  const [groups, setGroups] = useState(NO_GROUPS);
  useEffect(() => {
    let cancelled = false;
    void getBrowserScarnApiClient()
      .api.projects({ projectId: parseUuidV7(projectId) })
      ["concurrency-groups"].get({ query: { kind: "named" } })
      .then(({ data }) => {
        if (cancelled || !Array.isArray(data)) return;
        setGroups(
          data
            .filter((group) => group.per === "project")
            .map(({ name, max, waiting }) => ({ key: name, max, waiting }))
            .sort((a, b) => a.key.localeCompare(b.key)),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  return groups;
}
