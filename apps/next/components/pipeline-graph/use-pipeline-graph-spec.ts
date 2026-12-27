"use client";

import { useEffect, useMemo, useState } from "react";
import {
  translateDocumentToGraph,
  type StudioEdge,
  type StudioNode,
} from "@scarn/pipeline-studio-ui";
import {
  parseUuidV7,
  type PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import {
  stepSummarySchema,
  type StepSummary,
} from "@scarn/sdk/contracts/pipeline-document";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";

export type PipelineGraphSpecData = {
  nodes: StudioNode[];
  edges: StudioEdge[];
  loading: boolean;
  error: string;
};

type Graph = { nodes: StudioNode[]; edges: StudioEdge[] };
type PipelineDocument = Parameters<typeof translateDocumentToGraph>[0];
type VersionRef = Pick<
  PipelineVersionContract,
  "id" | "pipelineDefinitionId" | "version"
>;

const EMPTY_GRAPH: Graph = { nodes: [], edges: [] };
const NO_SUMMARIES: readonly StepSummary[] = [];

/**
 * Keyed by version id plus whether the step summaries had arrived. Versions
 * are immutable once published, so a translated (and laid-out) graph stays
 * valid for the lifetime of the tab and survives the overview being unmounted
 * and remounted. The summaries-pending graph (empty footers) is cached apart
 * from the final one so neither shadows the other.
 */
const graphCache = new Map<string, Graph>();

/** A version's step summaries, keyed by version id; immutable like the version. */
const summariesCache = new Map<string, readonly StepSummary[]>();
const summariesInFlight = new Map<string, Promise<readonly StepSummary[]>>();

export function __resetPipelineGraphSpecCacheForTests(): void {
  graphCache.clear();
  summariesCache.clear();
  summariesInFlight.clear();
}

async function fetchStepSummaries(
  version: VersionRef,
): Promise<readonly StepSummary[]> {
  const route = getBrowserScarnApiClient()
    .api["pipeline-definitions"]({
      pipelineDefinitionId: parseUuidV7(version.pipelineDefinitionId),
    })
    .versions({ version: version.version })["step-summaries"];
  return stepSummarySchema
    .array()
    .parse(await unwrapTreatyResponse(route.get()));
}

function loadStepSummaries(
  version: VersionRef,
): Promise<readonly StepSummary[]> {
  const inFlight = summariesInFlight.get(version.id);
  if (inFlight) return inFlight;
  const request = fetchStepSummaries(version)
    .then((summaries) => {
      summariesCache.set(version.id, summaries);
      return summaries;
    })
    .finally(() => {
      summariesInFlight.delete(version.id);
    });
  summariesInFlight.set(version.id, request);
  return request;
}

/**
 * The version's step summaries once loaded, or `null` while they are loading
 * or if they could not be loaded (the graph then keeps its empty footers).
 */
function useStepSummaries(
  version: VersionRef | null,
): readonly StepSummary[] | null {
  const versionId = version?.id ?? null;
  const pipelineDefinitionId = version?.pipelineDefinitionId ?? null;
  const versionNumber = version?.version ?? null;
  const [loaded, setLoaded] = useState<{
    versionId: string;
    summaries: readonly StepSummary[];
  } | null>(null);

  useEffect(() => {
    if (
      versionId === null ||
      pipelineDefinitionId === null ||
      versionNumber === null ||
      summariesCache.has(versionId)
    ) {
      return;
    }
    let cancelled = false;
    loadStepSummaries({
      id: versionId,
      pipelineDefinitionId,
      version: versionNumber,
    })
      .then((summaries) => {
        if (!cancelled) setLoaded({ versionId, summaries });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [versionId, pipelineDefinitionId, versionNumber]);

  if (!versionId) return null;
  return (
    summariesCache.get(versionId) ??
    (loaded?.versionId === versionId ? loaded.summaries : null)
  );
}

function translateVersion(
  version: PipelineVersionContract,
  summaries: readonly StepSummary[] | null,
): Graph {
  const key = `${version.id}:${summaries ? "summaries" : "pending"}`;
  const cached = graphCache.get(key);
  if (cached) return cached;
  const graph = translateDocumentToGraph(
    version.definition as unknown as PipelineDocument,
    undefined,
    undefined,
    { stepSummaries: summaries ?? NO_SUMMARIES },
  );
  graphCache.set(key, graph);
  return graph;
}

/**
 * Translates a run's pinned pipeline version (`definition_json`) into a
 * React Flow `{nodes, edges}` graph, with each step card's footer
 * (environment and connectors) from the version's step summaries. Until the
 * summaries arrive, or if they fail to load, step cards get empty footers
 * that reserve the row's height so the graph doesn't jump. `version: null`
 * means it is still loading; `failed` means it could not be loaded at all.
 */
export function usePipelineGraphSpec(
  version: PipelineVersionContract | null,
  failed = false,
): PipelineGraphSpecData {
  const summaries = useStepSummaries(version);
  return useMemo(() => {
    if (!version) {
      return failed
        ? {
            ...EMPTY_GRAPH,
            loading: false,
            error: "Failed to load pipeline graph",
          }
        : { ...EMPTY_GRAPH, loading: true, error: "" };
    }
    try {
      return {
        ...translateVersion(version, summaries),
        loading: false,
        error: "",
      };
    } catch (translateError) {
      return {
        ...EMPTY_GRAPH,
        loading: false,
        error:
          translateError instanceof Error
            ? translateError.message
            : "Failed to render pipeline graph",
      };
    }
  }, [version, failed, summaries]);
}
