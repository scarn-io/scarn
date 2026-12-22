"use client";

import { useState, type ReactNode } from "react";
import NextLink from "next/link";
import {
  Alert,
  Box,
  Button,
  Divider,
  Link,
  Stack,
  Typography,
} from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import type {
  ProjectFolderEntryContract,
  RunOutputsEntryContract,
} from "@scarn/api/frontend-contracts";
import { RightDrawer } from "@/components/common/right-drawer";
import {
  ArtifactMediaPreview,
  EXPIRED_MESSAGE,
} from "@/components/artifacts/artifact-media-preview";
import {
  artifactBundlePagePath,
  artifactPagePath,
} from "@/components/artifacts/artifact-page-path";
import { previewTypeOf } from "@/components/artifacts/artifact-preview-type";
import {
  triggerDownload,
  useArtifactDownloadUrl,
  useProjectArtifact,
  type ArtifactUrlState,
} from "@/components/artifacts/use-artifact-download-url";
import { taskRunPath } from "@/components/runs/task-run-path";
import { formatAbsoluteTime } from "@/components/work-items/comment-presentation";
import { expiryLabel, type FilesRow } from "./files-rows";
import { useProjectFileDownloadUrl, useTaskOfRun } from "./use-file-preview";

export type FileRow = Extract<FilesRow, { type: "file" }>;
type ProjectFile = Extract<ProjectFolderEntryContract, { type: "file" }>;
type RunOutput = Extract<RunOutputsEntryContract, { type: "output" }>;
type ProjectPath = (...segments: string[]) => string;

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Stack direction="row" spacing={2} alignItems="baseline">
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ width: 104, flexShrink: 0, fontWeight: 600 }}
      >
        {label}
      </Typography>
      <Typography
        variant="body2"
        component="div"
        sx={{ minWidth: 0, overflowWrap: "anywhere" }}
      >
        {children}
      </Typography>
    </Stack>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return (
    <Box component="span" sx={{ fontFamily: "var(--font-mono)" }}>
      {children}
    </Box>
  );
}

function PageLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link component={NextLink} href={href} underline="hover">
      {children}
    </Link>
  );
}

function DownloadButton({
  name,
  fetchUrl,
}: {
  name: string;
  fetchUrl: () => Promise<string | null>;
}) {
  const [downloading, setDownloading] = useState(false);
  return (
    <Button
      variant="contained"
      size="small"
      startIcon={<DownloadIcon />}
      loading={downloading}
      onClick={() => {
        setDownloading(true);
        void fetchUrl()
          .then((url) => {
            if (url) triggerDownload(url, name);
          })
          .finally(() => {
            setDownloading(false);
          });
      }}
    >
      Download
    </Button>
  );
}

function DrawerLayout({
  preview,
  buttons,
  details,
}: {
  preview: ReactNode;
  buttons: ReactNode;
  details: ReactNode;
}) {
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {buttons}
      </Stack>
      {preview}
      <Divider />
      <Stack spacing={1}>{details}</Stack>
    </Stack>
  );
}

const previewable = (
  file: { kind: string; name: string; contentType: string | null },
  sizeBytes: number | null,
) => previewTypeOf({ ...file, sizeBytes }) !== "none";

function Preview({
  file,
  sizeBytes,
  state,
}: {
  file: { kind: string; name: string; contentType: string | null };
  sizeBytes: number | null;
  state: ArtifactUrlState;
}) {
  return (
    <ArtifactMediaPreview
      kind={file.kind}
      name={file.name}
      contentType={file.contentType}
      sizeBytes={sizeBytes}
      state={
        previewable(file, sizeBytes) ? state : { status: "ready", url: null }
      }
    />
  );
}

function TaskRunLink({
  taskRunId,
  projectPath,
}: {
  taskRunId: string;
  projectPath: ProjectPath;
}) {
  const taskId = useTaskOfRun(taskRunId);
  if (taskId === null) return <Mono>{taskRunId}</Mono>;
  return (
    <PageLink href={taskRunPath(projectPath, { id: taskId })}>
      View the Task run
    </PageLink>
  );
}

function ProjectFileBody({
  projectId,
  row,
  file,
  projectPath,
  actions,
}: {
  projectId: string;
  row: FileRow;
  file: ProjectFile;
  projectPath: ProjectPath;
  actions: ReactNode;
}) {
  const { state, fetchUrl } = useProjectFileDownloadUrl(projectId, file.id, {
    auto: previewable(file, file.sizeBytes),
  });
  return (
    <DrawerLayout
      buttons={
        <>
          <DownloadButton name={file.name} fetchUrl={fetchUrl} />
          {actions}
        </>
      }
      preview={<Preview file={file} sizeBytes={file.sizeBytes} state={state} />}
      details={
        <>
          <DetailRow label="Path">
            <Mono>{file.path}</Mono>
          </DetailRow>
          <DetailRow label="Size">{row.size}</DetailRow>
          <DetailRow label="Kind">{row.kind}</DetailRow>
          <DetailRow label="Last modified">
            {formatAbsoluteTime(file.updatedAt)}
          </DetailRow>
          <DetailRow label="Modified by">{row.modifiedBy}</DetailRow>
          {file.updatedByTaskRunId !== null ? (
            <DetailRow label="Written by">
              <TaskRunLink
                taskRunId={file.updatedByTaskRunId}
                projectPath={projectPath}
              />
            </DetailRow>
          ) : null}
        </>
      }
    />
  );
}

function OutputRunDetails({
  projectId,
  output,
  projectPath,
}: {
  projectId: string;
  output: RunOutput;
  projectPath: ProjectPath;
}) {
  const artifact = useProjectArtifact(projectId, output.artifactId);
  if (artifact.status !== "loaded") return null;
  const { pipelineRunId, nodeKey } = artifact.artifact;
  if (pipelineRunId === null) {
    return (
      <DetailRow label="Run">
        <TaskRunLink taskRunId={output.taskRunId} projectPath={projectPath} />
      </DetailRow>
    );
  }
  const runPath = projectPath("runs", pipelineRunId);
  return (
    <>
      <DetailRow label="Run">
        <PageLink href={runPath}>View the run</PageLink>
      </DetailRow>
      {nodeKey !== null ? (
        <DetailRow label="Step">
          <PageLink
            href={`${runPath}?${new URLSearchParams({ step: nodeKey }).toString()}`}
          >
            <Mono>{nodeKey}</Mono>
          </PageLink>
        </DetailRow>
      ) : null}
    </>
  );
}

function RunOutputBody({
  projectId,
  row,
  output,
  projectPath,
  actions,
}: {
  projectId: string;
  row: FileRow;
  output: RunOutput;
  projectPath: ProjectPath;
  actions: ReactNode;
}) {
  const { state, fetchUrl } = useArtifactDownloadUrl(
    { id: output.artifactId, taskRunId: output.taskRunId },
    { auto: !output.expired && previewable(output, output.sizeBytes) },
  );
  const expired = output.expired || state.status === "expired";
  return (
    <DrawerLayout
      buttons={
        <>
          {expired ? null : (
            <DownloadButton name={output.name} fetchUrl={fetchUrl} />
          )}
          <Button
            component={NextLink}
            href={artifactPagePath(projectId, output.artifactId)}
            size="small"
            variant="outlined"
            endIcon={<OpenInNewIcon fontSize="inherit" />}
          >
            Open artifact page
          </Button>
          {output.bundle ? (
            <Button
              component={NextLink}
              href={artifactBundlePagePath(projectId, output.bundle.id)}
              size="small"
              variant="outlined"
              endIcon={<OpenInNewIcon fontSize="inherit" />}
            >
              Open {output.bundle.name}
            </Button>
          ) : null}
          {actions}
        </>
      }
      preview={
        expired ? (
          <Alert severity="info">{EXPIRED_MESSAGE}</Alert>
        ) : (
          <Preview file={output} sizeBytes={output.sizeBytes} state={state} />
        )
      }
      details={
        <>
          <DetailRow label="Path">
            <Mono>{output.path}</Mono>
          </DetailRow>
          <DetailRow label="Size">{row.size}</DetailRow>
          <DetailRow label="Kind">{row.kind}</DetailRow>
          <DetailRow label="Saved">
            {formatAbsoluteTime(output.createdAt)}
          </DetailRow>
          <DetailRow label="Expires">
            {expiryLabel(output.expiresAt, output.expired)}
          </DetailRow>
          <OutputRunDetails
            projectId={projectId}
            output={output}
            projectPath={projectPath}
          />
        </>
      }
    />
  );
}

/**
 * The right-side drawer for one file in Settings → Files: a preview, a
 * Download button, its details, and who or which run wrote it. Run outputs
 * link to their artifact page (and HTML bundle page) for the full view.
 * `actions` is where file actions (rename, move, delete) plug in.
 */
export function FileDrawer({
  projectId,
  row,
  onClose,
  projectPath,
  actions,
}: {
  projectId: string;
  row: FileRow | null;
  onClose: () => void;
  projectPath: ProjectPath;
  actions?: ReactNode;
}) {
  return (
    <RightDrawer open={row !== null} onClose={onClose} title={row?.name ?? ""}>
      {row === null ? null : row.entry.type === "file" ? (
        <ProjectFileBody
          key={row.key}
          projectId={projectId}
          row={row}
          file={row.entry}
          projectPath={projectPath}
          actions={actions}
        />
      ) : (
        <RunOutputBody
          key={row.key}
          projectId={projectId}
          row={row}
          output={row.entry}
          projectPath={projectPath}
          actions={actions}
        />
      )}
    </RightDrawer>
  );
}
