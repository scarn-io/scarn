"use client";

import { useCallback } from "react";
import type { RunOutputsEntryContract } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import {
  FILES_PAGE_SIZE,
  runOutputsQuery,
  type RunsLocation,
  type FilesSort,
} from "./files-location";
import { usePagedListing, type PagedListing } from "./use-paged-listing";

/**
 * One level of `/runs`, seeded from the server-rendered first page, with
 * "load more" for the rest.
 */
export function useRunOutputs(
  projectId: string,
  location: RunsLocation,
  sort: FilesSort,
  initial: { items: RunOutputsEntryContract[]; nextAfter: string | null },
): PagedListing<RunOutputsEntryContract> {
  const fetchPage = useCallback(
    (after: string) =>
      getBrowserScarnApiClient()
        .api.projects({ projectId })
        ["run-outputs"].get({
          query: {
            ...runOutputsQuery(location),
            sort,
            limit: FILES_PAGE_SIZE,
            after,
          },
        }),
    [projectId, location, sort],
  );
  return usePagedListing(initial, fetchPage, "Couldn't load more outputs.");
}
