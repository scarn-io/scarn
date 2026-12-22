"use client";

import { useCallback, useEffect, useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { DELETED_MESSAGE } from "@/components/artifacts/artifact-media-preview";
import type { ArtifactUrlState } from "@/components/artifacts/use-artifact-download-url";

/**
 * Mints a short-lived presigned URL for one project file. `fetchUrl` mints a
 * fresh one (e.g. for Download, after the preview's may have lapsed).
 */
export function useProjectFileDownloadUrl(
  projectId: string,
  fileId: string | null,
  { auto }: { auto: boolean },
): { state: ArtifactUrlState; fetchUrl: () => Promise<string | null> } {
  const [state, setState] = useState<ArtifactUrlState>({ status: "loading" });

  const fetchUrl = useCallback(async (): Promise<string | null> => {
    if (fileId === null) return null;
    const { data, error } = await getBrowserScarnApiClient()
      .api.projects({ projectId: parseUuidV7(projectId) })
      .files["download-url"].get({ query: { id: parseUuidV7(fileId) } });
    if (error) {
      setState({
        status: "error",
        message:
          error.status === 404
            ? DELETED_MESSAGE
            : parseApiError(error, "Could not load this file."),
      });
      return null;
    }
    setState({ status: "ready", url: data.url });
    return data.url;
  }, [projectId, fileId]);

  useEffect(() => {
    if (auto) void fetchUrl();
  }, [auto, fetchUrl]);

  return { state, fetchUrl };
}

/** The Task a Task run belongs to, for linking to its page; null until known. */
export function useTaskOfRun(taskRunId: string | null): string | null {
  const [taskId, setTaskId] = useState<string | null>(null);

  useEffect(() => {
    setTaskId(null);
    if (taskRunId === null) return;
    let cancelled = false;
    void getBrowserScarnApiClient()
      .api["task-runs"]({ taskRunId: parseUuidV7(taskRunId) })
      .get()
      .then(({ data }) => {
        if (!cancelled && data) setTaskId(data.taskId);
      });
    return () => {
      cancelled = true;
    };
  }, [taskRunId]);

  return taskId;
}
