"use client";

/**
 * Loader for the start dialog's environment field: the project's named
 * environments. It settles to an empty list when its request fails, so the
 * dialog still opens.
 */
import { useEffect, useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";

export type ProjectEnvironment = { name: string; description: string | null };

/** `load`'s result for the current `key`; `initial` until it settles, or when `load` is `null`. */
function useLoaded<T>(
  load: (() => Promise<T | null | undefined>) | null,
  initial: T,
  key: string,
): T {
  const [loaded, setLoaded] = useState<{ key: string; value: T } | null>(null);
  const hasLoader = load !== null;
  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    void load()
      .catch(() => null)
      .then((value) => {
        if (!cancelled) setLoaded({ key, value: value ?? initial });
      });
    return () => {
      cancelled = true;
    };
  }, [key, hasLoader]);
  return hasLoader && loaded?.key === key ? loaded.value : initial;
}

const NO_ENVIRONMENTS: ProjectEnvironment[] = [];

/** The project's named environments, sorted by name. */
export function useProjectEnvironments(
  projectId: string,
): ProjectEnvironment[] {
  return useLoaded(
    async () => {
      const { data } = await getBrowserScarnApiClient()
        .api.projects({ projectId: parseUuidV7(projectId) })
        .environments.get();
      return Array.isArray(data)
        ? data
            .map(({ name, description }) => ({ name, description }))
            .sort((a, b) => a.name.localeCompare(b.name))
        : null;
    },
    NO_ENVIRONMENTS,
    projectId,
  );
}
