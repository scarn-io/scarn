"use client";

import { useCallback } from "react";
import type { ProjectFolderEntryContract } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { projectFilesQuery, type FilesView } from "./files-location";
import { usePagedListing, type PagedListing } from "./use-paged-listing";

/**
 * One project folder's entries, seeded from the server-rendered first page,
 * with "load more" for the rest.
 */
export function useProjectFiles(
  projectId: string,
  view: FilesView,
  initial: { items: ProjectFolderEntryContract[]; nextAfter: string | null },
): PagedListing<ProjectFolderEntryContract> {
  const fetchPage = useCallback(
    (after: string) =>
      getBrowserScarnApiClient()
        .api.projects({ projectId })
        .files.get({ query: { ...projectFilesQuery(view), after } }),
    [projectId, view],
  );
  return usePagedListing(initial, fetchPage, "Couldn't load more files.");
}
