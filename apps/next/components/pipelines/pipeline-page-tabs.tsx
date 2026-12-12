"use client";

import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import {
  parseUuidV7,
  stepDefinitionSchema,
} from "@scarn/api/frontend-contracts";
import type {
  PipelineDefinitionContract,
  StepDefinitionContract,
} from "@scarn/api/frontend-contracts";
import { unwrapTreatyResponse } from "../../app/_lib/scarn-treaty";
import AddIcon from "@mui/icons-material/Add";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import NextLink from "next/link";
import { Box, Button, Stack, Tab, Tabs } from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { AutomationMapPanel } from "../automation-graph/automation-map-panel";
import { ConcurrencyGroupsPanel } from "../concurrency-groups/concurrency-groups-panel";
import { PageHeader } from "../page-header";
import {
  useHasProjectPermission,
  useIsProjectMember,
  useProjectPath,
} from "../project-route-context";
import { PipelineBuilderModal } from "./pipeline-builder-modal";
import { PipelineCards } from "./pipeline-cards";
import { PipelinesAutomationsSection } from "./pipelines-automations-section";
import { StepLibraryTab } from "./step-library-tab";
import { usePipelineDefinitions } from "./use-pipeline-definitions";
import { useProjectLiveCounts } from "./use-pipeline-live-counts";

const stepDefinitionsArraySchema = z.array(stepDefinitionSchema);

type LibraryTab = "step-library" | "automation-map" | "concurrency-groups";

/**
 * The Pipelines & Automations page body: automations (what starts work)
 * with their switches, the pipelines (what runs) as cards with live counts,
 * then the Step Library, the automation map and the concurrency groups.
 */
export function PipelinePageTabs({
  projectId,
  projectRef,
  selectedPipelineDefinitionId,
}: {
  projectId: string;
  /** The project's `owner/slug` ref, as the CLI commands take it. */
  projectRef: string;
  selectedPipelineDefinitionId?: string | null;
}) {
  const isMember = useIsProjectMember();
  const projectPath = useProjectPath();
  const canEditPipelines = useHasProjectPermission("pipelines:write");
  const canManage = isMember && canEditPipelines;
  const [libraryTab, setLibraryTab] = useState<LibraryTab>("step-library");
  const [builderOpen, setBuilderOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [stepDefinitions, setStepDefinitions] = useState<
    StepDefinitionContract[]
  >([]);
  const [createdPipelineId, setCreatedPipelineId] = useState<string | null>(
    null,
  );
  const definitions = usePipelineDefinitions(projectId, showArchived);
  const liveCounts = useProjectLiveCounts(projectId);
  const { upsert } = definitions;

  const loadStepDefinitions = useCallback(async () => {
    try {
      const data = await unwrapTreatyResponse(
        getBrowserScarnApiClient().api["step-definitions"].get({
          query: { projectId: parseUuidV7(projectId) },
        }),
      );
      setStepDefinitions(stepDefinitionsArraySchema.parse(data));
    } catch {
      // non-fatal: pipeline builder will show empty steps list
    }
  }, [projectId]);

  useEffect(() => {
    if (canManage) void loadStepDefinitions();
  }, [canManage, loadStepDefinitions]);

  const handlePipelineCreated = useCallback(
    (pipeline: PipelineDefinitionContract) => {
      upsert(pipeline);
      setCreatedPipelineId(pipeline.id);
      setBuilderOpen(false);
    },
    [upsert],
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
            <Stack direction="row" spacing={1}>
              <Button
                variant="contained"
                startIcon={<AutoAwesomeIcon />}
                component={NextLink}
                href={projectPath("pipelines", "new")}
              >
                New with AI
              </Button>
              <Button
                variant="outlined"
                startIcon={<AddIcon />}
                onClick={() => {
                  setBuilderOpen(true);
                }}
              >
                New Pipeline
              </Button>
            </Stack>
          ) : null
        }
      />

      <Stack spacing={4}>
        <PipelinesAutomationsSection
          projectId={projectId}
          pipelineNames={pipelineNames}
          inProgress={liveCounts.automations}
        />

        <PipelineCards
          state={definitions}
          counts={liveCounts.pipelines}
          projectRef={projectRef}
          canManage={canManage}
          showArchived={showArchived}
          onShowArchivedChange={setShowArchived}
          selectedPipelineDefinitionId={
            createdPipelineId ?? selectedPipelineDefinitionId ?? null
          }
          onChanged={upsert}
        />

        <Box component="section">
          <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 3 }}>
            <Tabs
              value={libraryTab}
              onChange={(_, value: LibraryTab) => {
                setLibraryTab(value);
              }}
              aria-label="Step library, automation map and concurrency groups"
            >
              <Tab label="Step Library" value="step-library" />
              <Tab label="Automation map" value="automation-map" />
              <Tab label="Concurrency groups" value="concurrency-groups" />
            </Tabs>
          </Box>
          {libraryTab === "step-library" ? (
            <StepLibraryTab projectId={projectId} canManage={canManage} />
          ) : null}
          {libraryTab === "automation-map" ? (
            <AutomationMapPanel projectId={projectId} />
          ) : null}
          {libraryTab === "concurrency-groups" ? (
            <ConcurrencyGroupsPanel projectId={projectId} />
          ) : null}
        </Box>
      </Stack>

      {canManage ? (
        <PipelineBuilderModal
          open={builderOpen}
          projectId={projectId}
          stepDefinitions={stepDefinitions}
          onCreated={handlePipelineCreated}
          onClose={() => {
            setBuilderOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
