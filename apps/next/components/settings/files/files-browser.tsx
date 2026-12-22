"use client";

import type { ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Stack,
  Typography,
} from "@mui/material";
import type {
  FilesSearchHitContract,
  ProjectFilesUsageContract,
  ProjectFolderEntryContract,
  RunOutputsEntryContract,
} from "@scarn/api/frontend-contracts";
import { FilesBreadcrumb } from "./files-breadcrumb";
import { filesCrumbs, type RunsLabels } from "./files-crumbs";
import {
  FILES_SEARCH_MIN_LENGTH,
  filesViewHref,
  viewAt,
  type FilesView,
  type RunsLocation,
} from "./files-location";
import {
  projectEntryRow,
  runOutputsEntryRow,
  runsFolderRow,
  searchHitRow,
  type FilesRow,
  type Writers,
} from "./files-rows";
import { FilesTable, type FilesSelection } from "./files-table";
import { FilesToolbar } from "./files-toolbar";
import { FilesUsage } from "./files-usage";
import { useFilesSearch } from "./use-files-search";
import { useProjectFiles } from "./use-project-files";
import { useRunOutputs } from "./use-run-outputs";
import type { PagedListing } from "./use-paged-listing";

type Page<Item> = { items: Item[]; nextAfter: string | null };

export type FilesListing =
  | {
      area: "project";
      page: Page<ProjectFolderEntryContract>;
      /** The `runs` folder's last modified, shown at the root; null if no outputs. */
      runsUpdatedAt: string | null;
    }
  | { area: "runs"; page: Page<RunOutputsEntryContract>; labels: RunsLabels }
  | {
      area: "search";
      page: Page<FilesSearchHitContract>;
      /** The breadcrumb labels when searching from under `/runs`. */
      labels: RunsLabels;
    };

export type OpenFileHandler = (
  row: Extract<FilesRow, { type: "file" }>,
) => void;

/** What the table adds for writing: row checkboxes and row actions. */
export type FilesTableWrites = {
  selection?: FilesSelection;
  rowActions?: (row: FilesRow) => ReactNode;
};

type BrowserProps = {
  projectId: string;
  view: FilesView;
  listing: FilesListing;
  usage: ProjectFilesUsageContract | null;
  writers: Writers;
  onOpenFile?: OpenFileHandler;
  toolbarActions?: ReactNode;
  tableWrites?: FilesTableWrites;
};

function EmptyState({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Card variant="outlined">
      <CardContent>
        <Stack spacing={1}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" component="div">
            {children}
          </Typography>
        </Stack>
      </CardContent>
    </Card>
  );
}

function emptyMessage(view: FilesView): { title: string; body: ReactNode } {
  const { location } = view;
  if (view.q) {
    return view.q.length < FILES_SEARCH_MIN_LENGTH
      ? {
          title: "Keep typing",
          body: `Search needs at least ${String(FILES_SEARCH_MIN_LENGTH)} characters.`,
        }
      : {
          title: "No matching files",
          body: "No file or run output in this project has a path containing that.",
        };
  }
  if (location.area === "runs") {
    return {
      title: "No outputs here",
      body: "Files your Task runs save as artifacts show up here, by pipeline, run and step.",
    };
  }
  if (view.kind) {
    return {
      title: "No matching files",
      body: "Nothing in this folder is of that kind.",
    };
  }
  if (location.path === "/") {
    return {
      title: "No files yet",
      body: (
        <>
          Upload documents, data and media to share them with your team and your
          code steps. Upload from the command line with{" "}
          <code>scarn files put &lt;local&gt; &lt;path&gt;</code>, or let code
          steps write them with <code>ctx.files</code>. Folders are created as
          you upload into them.
        </>
      ),
    };
  }
  return { title: "This folder is empty", body: "It has no files left." };
}

function FilesListingView({
  view,
  listing,
  rows,
  onOpenFile,
  tableWrites,
}: {
  view: FilesView;
  listing: PagedListing<unknown>;
  rows: FilesRow[];
  onOpenFile: OpenFileHandler | undefined;
  tableWrites?: FilesTableWrites | undefined;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const hasEntries = listing.items.length > 0;
  const empty = hasEntries ? null : emptyMessage(view);

  return (
    <Stack spacing={2}>
      {listing.error ? <Alert severity="warning">{listing.error}</Alert> : null}
      {rows.length > 0 ? (
        <FilesTable
          rows={rows}
          sort={view.q ? null : view.sort}
          label={view.q ? "Search results" : "Files in this folder"}
          onSortChange={(sort) => {
            router.push(filesViewHref(pathname, { ...view, sort }));
          }}
          hrefOf={(location) => filesViewHref(pathname, viewAt(view, location))}
          {...(onOpenFile ? { onOpenFile } : {})}
          {...tableWrites}
        />
      ) : null}
      {empty ? <EmptyState title={empty.title}>{empty.body}</EmptyState> : null}
      {listing.hasMore ? (
        <Stack direction="row" justifyContent="center">
          <Button onClick={listing.loadMore} loading={listing.isLoadingMore}>
            Load more
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}

function ProjectFolder({
  projectId,
  view,
  listing,
  writers,
  onOpenFile,
  tableWrites,
}: Omit<BrowserProps, "listing" | "usage"> & {
  listing: Extract<FilesListing, { area: "project" }>;
}) {
  const files = useProjectFiles(projectId, view, listing.page);
  const atRoot =
    view.location.area === "project" &&
    view.location.path === "/" &&
    !view.kind;
  const rows = [
    ...(atRoot ? [runsFolderRow(listing.runsUpdatedAt)] : []),
    ...files.items.map((entry) => projectEntryRow(entry, writers)),
  ];
  return (
    <FilesListingView
      view={view}
      listing={files}
      rows={rows}
      onOpenFile={onOpenFile}
      tableWrites={tableWrites}
    />
  );
}

function RunsFolder({
  projectId,
  view,
  location,
  listing,
  onOpenFile,
  tableWrites,
}: {
  projectId: string;
  view: FilesView;
  location: RunsLocation;
  listing: Extract<FilesListing, { area: "runs" }>;
  onOpenFile: OpenFileHandler | undefined;
  tableWrites?: FilesTableWrites | undefined;
}) {
  const outputs = useRunOutputs(projectId, location, view.sort, listing.page);
  return (
    <FilesListingView
      view={view}
      listing={outputs}
      rows={outputs.items.map((entry) => runOutputsEntryRow(location, entry))}
      onOpenFile={onOpenFile}
      tableWrites={tableWrites}
    />
  );
}

function SearchResults({
  projectId,
  view,
  listing,
  writers,
  onOpenFile,
  tableWrites,
}: Omit<BrowserProps, "listing" | "usage"> & {
  listing: Extract<FilesListing, { area: "search" }>;
}) {
  const results = useFilesSearch(projectId, view, listing.page);
  return (
    <FilesListingView
      view={view}
      listing={results}
      rows={results.items.map((hit) => searchHitRow(hit, writers))}
      onOpenFile={onOpenFile}
      tableWrites={tableWrites}
    />
  );
}

/**
 * Settings → Files: the project's files and, under `runs`, what its runs
 * wrote. A breadcrumb of the current folder sits above a toolbar and a
 * table of the folder, like GitHub's file list. Searching lists matches
 * from the whole project instead, each with its full path. Where you are,
 * the sort and the filters live in the URL (see `files-location.ts`). `onOpenFile`,
 * `toolbarActions` and `tableWrites` are where the file drawer and the
 * write actions plug in.
 */
export function FilesBrowser({
  projectId,
  view,
  listing,
  usage,
  writers,
  onOpenFile,
  toolbarActions,
  tableWrites,
}: BrowserProps) {
  const router = useRouter();
  const pathname = usePathname();
  const crumbs = filesCrumbs(
    view,
    listing.area === "project" ? {} : listing.labels,
  );

  return (
    <Stack spacing={2.5}>
      {usage ? <FilesUsage usage={usage} /> : null}
      <FilesBreadcrumb
        crumbs={crumbs}
        hrefOf={(crumb) => filesViewHref(pathname, crumb.view)}
      />
      <FilesToolbar
        view={view}
        actions={toolbarActions}
        onFilterChange={({ q, kind }) => {
          router.push(filesViewHref(pathname, { ...view, q, kind }));
        }}
      />
      {listing.area === "search" ? (
        <SearchResults
          projectId={projectId}
          view={view}
          listing={listing}
          writers={writers}
          onOpenFile={onOpenFile}
          {...(tableWrites ? { tableWrites } : {})}
        />
      ) : listing.area === "project" ? (
        <ProjectFolder
          projectId={projectId}
          view={view}
          listing={listing}
          writers={writers}
          onOpenFile={onOpenFile}
          {...(tableWrites ? { tableWrites } : {})}
        />
      ) : view.location.area === "runs" ? (
        <RunsFolder
          projectId={projectId}
          view={view}
          location={view.location}
          listing={listing}
          onOpenFile={onOpenFile}
          {...(tableWrites ? { tableWrites } : {})}
        />
      ) : null}
    </Stack>
  );
}
