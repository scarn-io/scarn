"use client";

import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import NextLink from "next/link";
import { Box, Button, Stack, Tab, Tabs } from "@mui/material";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { AutomationMapPanel } from "../automation-graph/automation-map-panel";
import { ConcurrencyGroupsPanel } from "../concurrency-groups/concurrency-groups-panel";
import { PageHeader } from "../page-header";
import {
  useHasProjectPermission,
  useIsProjectMember,
  useProjectPath,
} from "../project-route-context";
import { PipelineCards } from "./pipeline-cards";
import { PipelinesAutomationsSection } from "./pipelines-automations-section";
import { StepLibraryTab } from "./step-library-tab";
import type { OwnerFilter } from "./owner-filter";
import { OwnerFilterMenu } from "./setup-owner";
import { usePipelineDefinitions } from "./use-pipeline-definitions";
import { useProjectLiveCounts } from "./use-pipeline-live-counts";

type LibraryTab = "step-library" | "automation-map" | "concurrency-groups";

/**
 * The Pipelines & Automations page body: a toolbar with the Owner filter,
 * automations (what starts work) with their switches, the pipelines (what
 * runs) as cards with live counts, then Steps, the automation map and the
 * concurrency groups.
 */
export function PipelinePageTabs({
  projectId,
  projectRef,
  selectedPipelineDefinitionId,
  owner = null,
}: {
  projectId: string;
  /** The project's `owner/slug` ref, as the CLI commands take it. */
  projectRef: string;
  selectedPipelineDefinitionId?: string | null;
  /** The Owner filter, from `?owner=`. */
  owner?: OwnerFilter | null;
}) {
  const isMember = useIsProjectMember();
  const projectPath = useProjectPath();
  const searchParams = useSearchParams();
  const canEditPipelines = useHasProjectPermission("pipelines:write");
  const canManage = isMember && canEditPipelines;
  const [libraryTab, setLibraryTab] = useState<LibraryTab>("step-library");
  const [showArchived, setShowArchived] = useState(false);
  const definitions = usePipelineDefinitions(projectId, showArchived);
  const liveCounts = useProjectLiveCounts(projectId);
  const basePath = projectPath("pipelines");
  const ownerHref = useCallback(
    (next: OwnerFilter | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next === null) params.delete("owner");
      else params.set("owner", next);
      const query = params.toString();
      return query === "" ? basePath : `${basePath}?${query}`;
    },
    [basePath, searchParams],
  );

  const loadedDefinitions =
    definitions.status === "loaded" ? definitions.definitions : null;

  const pipelineNames = useMemo(
    () =>
      new Map(
        (loadedDefinitions ?? []).map((definition) => [
          definition.key,
          definition.name,
        ]),
      ),
    [loadedDefinitions],
  );

  return (
    <>
      <PageHeader
        title="Pipelines & Automations"
        description="Automations decide when a run starts; pipelines are what runs."
        actions={
          canManage ? (
            <Button
              variant="contained"
              startIcon={<AutoAwesomeIcon />}
              component={NextLink}
              href={projectPath("pipelines", "new")}
            >
              New with AI
            </Button>
          ) : null
        }
      />

      <Stack
        direction="row"
        flexWrap="wrap"
        useFlexGap
        spacing={1}
        aria-label="Filters"
        role="toolbar"
        sx={{ mb: 2 }}
      >
        <OwnerFilterMenu active={owner} ownerHref={ownerHref} />
      </Stack>

      <Stack spacing={4}>
        <PipelinesAutomationsSection
          projectId={projectId}
          pipelineNames={pipelineNames}
          inProgress={liveCounts.automations}
          owner={owner}
        />

        <PipelineCards
          state={definitions}
          owner={owner}
          counts={liveCounts.pipelines}
          projectRef={projectRef}
          canManage={canManage}
          showArchived={showArchived}
          onShowArchivedChange={setShowArchived}
          selectedPipelineDefinitionId={selectedPipelineDefinitionId ?? null}
          onChanged={definitions.upsert}
        />

        <Box component="section">
          <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 3 }}>
            <Tabs
              value={libraryTab}
              onChange={(_, value: LibraryTab) => {
                setLibraryTab(value);
              }}
              aria-label="Steps, automation map and concurrency groups"
            >
              <Tab label="Steps" value="step-library" />
              <Tab label="Automation map" value="automation-map" />
              <Tab label="Concurrency groups" value="concurrency-groups" />
            </Tabs>
          </Box>
          {libraryTab === "step-library" ? (
            <StepLibraryTab projectId={projectId} />
          ) : null}
          {libraryTab === "automation-map" ? (
            <AutomationMapPanel projectId={projectId} />
          ) : null}
          {libraryTab === "concurrency-groups" ? (
            <ConcurrencyGroupsPanel projectId={projectId} />
          ) : null}
        </Box>
      </Stack>

    </>
  );
}
