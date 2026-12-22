"use client";

import { useCallback } from "react";
import type { FilesSearchHitContract } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { filesSearchQuery, type FilesView } from "./files-location";
import { usePagedListing, type PagedListing } from "./use-paged-listing";

/**
 * Search results across the whole project, seeded from the server-rendered
 * first page, with "load more" for the rest.
 */
export function useFilesSearch(
  projectId: string,
  view: FilesView,
  initial: { items: FilesSearchHitContract[]; nextAfter: string | null },
): PagedListing<FilesSearchHitContract> {
  const fetchPage = useCallback(
    (after: string) =>
      getBrowserScarnApiClient()
        .api.projects({ projectId })
        .files.search.get({ query: { ...filesSearchQuery(view), after } }),
    [projectId, view],
  );
  return usePagedListing(initial, fetchPage, "Couldn't load more results.");
}
