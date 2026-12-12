"use client";

import { useCallback, useState } from "react";
import type { ProjectSetupStatusContract } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { usePolledLoad } from "@/components/use-polled-load";

export type ProjectPresence = ProjectSetupStatusContract["presence"];

export type ProjectPresenceState = {
  /** The last setup status read; kept through a failed re-read. */
  status: ProjectSetupStatusContract | null;
  /** `unknown` when the last read failed: an error never reads as offline. */
  presence: ProjectPresence;
  /** False until the first read has answered, either way. */
  loaded: boolean;
  refresh: () => void;
};

/**
 * Polls `GET /projects/:projectId/setup-status` while the tab is visible:
 * whether a machine can pick up this project's work, plus what onboarding
 * needs (the viewer's machines, a count of teammates', the first pipeline).
 */
export function useProjectPresence(
  projectId: string,
  { intervalMs = 30_000 }: { intervalMs?: number } = {},
): ProjectPresenceState {
  const [status, setStatus] = useState<ProjectSetupStatusContract | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (isCancelled: () => boolean) => {
      try {
        const { data, error } = await getBrowserScarnApiClient()
          .api.projects({ projectId })
          ["setup-status"].get();
        if (isCancelled()) return;
        if (error) {
          setFailed(true);
          return;
        }
        setStatus(data);
        setFailed(false);
      } catch {
        if (!isCancelled()) setFailed(true);
      }
    },
    [projectId],
  );

  const refresh = usePolledLoad(load, true, intervalMs);

  return {
    status,
    presence: failed || !status ? "unknown" : status.presence,
    loaded: failed || status !== null,
    refresh,
  };
}
