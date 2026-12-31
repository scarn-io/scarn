"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { authClient } from "@/app/_lib/auth-client";
import {
  useHasProjectPermission,
  useIsProjectMember,
} from "@/components/project-route-context";
import { useCompactSidebar } from "@/components/sidebar-nav";
import { useProjectRun } from "@/components/runs/use-project-run";
import { ExecutionDetailHeader } from "./execution-detail-header";
import { buildHeaderStep, stepRerunActions } from "./execution-header-step";
import { ExecutionMainBanner } from "./execution-main-banner";
import { useExecutionDetail } from "./use-execution-detail";
import { useWaitControls } from "./use-wait-controls";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import {
  RUN_DETAILS,
  buildRailHref,
  buildSelectionHref,
  buildStepPageHref,
  parseExecutionDetailSelection,
  parseLogFilter,
  parseRailParam,
  parseRunDetailsOpen,
  parseRunParam,
  parseStepView,
  parseUnplacedVisitId,
  pinSelection,
  type StepNavSelection,
  type StepPagePatch,
} from "./execution-detail-params";
import {
  canRerunVisit,
  startVisit,
  unsettledRunReason,
} from "./execution-step-action-guards";
import { StepActionsMenu, type StepMenuAction } from "./step-actions-menu";
import { laneLabel } from "./visit-labels";
import { ExecutionOverview } from "./execution-overview";
import {
  buildExecutionStepItems,
  selectionForVisit,
} from "./execution-step-items";
import { ExecutionStepPane, resolveSelectedStep } from "./execution-step-pane";
import { openingVisit, placesAtOnce, stepsSoFar } from "./landing-visit";
import { OverruleProvider } from "./overrule-route-section";
import { useOverruleControls } from "./use-overrule-controls";
import { useRerunDialog } from "./use-rerun-dialog";
import type { RerunScope } from "./rerun-dialog";
import { RunDetailsDrawer } from "./run-details-drawer";
import {
  RunOverviewPane,
  RunPageLayout,
  RunPageUnavailable,
} from "./run-page-layout";
import { RunRail } from "./run-rail";
import { conversationCutOff } from "./attempt-conversation";
import { RunAttemptPicker } from "./run-attempt-picker";
import { latestAttemptNumber } from "./run-attempt-view";
import { useRunReload, useRunRowRefresh } from "./use-run-row-refresh";
import { useAttemptNavigation, useShownAttempt } from "./use-shown-attempt";
import { useShownRunRow } from "./use-shown-run-row";
import { TaskRunLogsCacheProvider } from "./use-task-run-logs";
import { VisitTimeline } from "./visit-timeline";
import { buildVisitTimeline } from "./visit-timeline-entries";

/**
 * A pipeline run's page: the step rail, and beside it one scroller holding
 * the shared run header and the selected visit's pane (its status line,
 * sticky tabs and body), so the header scrolls away like GitHub's job log
 * while the rail keeps its own scroll. With no `?step=` it lands on
 * `landingVisit`; the run's overview (input, graph, lanes) is the Details
 * drawer's Run tab. Everything shown is one attempt of the run
 * (`useShownAttempt`); actions take the whole run, and only the latest
 * attempt has them.
 */
export function ExecutionDetailView({
  projectId,
  executionId,
  runPollIntervalMs,
}: {
  projectId: string;
  executionId: string;
  /** Overrides the run row's poll interval (tests). */
  runPollIntervalMs?: number;
}) {
  useCompactSidebar();
  const runRow = useProjectRun(
    projectId,
    { type: "pipeline", id: executionId },
    runPollIntervalMs,
  );
  const viewerUserId = authClient.useSession().data?.user.id ?? null;
  const isMember = useIsProjectMember();
  const canWriteExecutions = useHasProjectPermission("executions:write");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    execution: run,
    definition,
    version,
    workItem,
    loading,
    error,
    actionError,
    pendingActionLabel,
    isMutating,
    rerunVisit,
    postVisitRoute,
    sendVisitMessage,
    reload,
    ...mutations
  } = useExecutionDetail(projectId, executionId);
  const { shown, params } = useShownAttempt(run, searchParams);
  const execution = shown?.execution ?? null;
  const readOnly = shown !== null && !shown.latest;
  const overrule = useOverruleControls({
    execution: run,
    version,
    viewerUserId,
    canWrite: canWriteExecutions && !readOnly,
    postVisitRoute,
    reload,
  });
  const { openRerun, dialog: rerunDialog } = useRerunDialog({
    execution: run,
    version,
    rerunVisit,
    reload,
  });
  const { controls: waitControls, toast } = useWaitControls({
    run: runRow.run,
    definition: version?.definition ?? null,
    pending: isMutating,
    mutations,
    hasWorkItem: Boolean(run?.workItemId),
    readOnly,
  });

  useRunRowRefresh(run, runRow.refresh);
  useRunReload(run, runRow.run, reload);
  const row = useShownRunRow({
    row: runRow.notFound ? null : runRow.run,
    run,
    shown,
    version,
    viewerUserId,
  });

  // The selection, step page view and rail mode live in the URL
  // (`execution-detail-params.ts`), so the view is a shareable link.
  const urlSelection = parseExecutionDetailSelection(params);
  const unplacedVisitId = parseUnplacedVisitId(params);
  const stepView = parseStepView(params);
  const logFilter = parseLogFilter(params);
  const logsRunNumber = parseRunParam(params);
  const detailsOpen = parseRunDetailsOpen(params);
  const railMode = parseRailParam(params);

  // Below `md` the rail is a collapsible panel atop main, toggled by CSS
  // breakpoints so first paint matches the server render.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mainScrollRef = useRef<HTMLDivElement>(null);

  const stepItems = useMemo(
    () => (execution ? buildExecutionStepItems({ execution, version }) : []),
    [execution, version],
  );
  const opening = execution ? openingVisit(execution, unplacedVisitId) : null;
  const selection: StepNavSelection =
    urlSelection.kind === "overview" && opening
      ? selectionForVisit(stepItems, opening)
      : urlSelection;
  const selected = resolveSelectedStep(stepItems, selection);
  const timeline = useMemo(
    () =>
      execution ? buildVisitTimeline(execution, stepItems, viewerUserId) : [],
    [execution, stepItems, viewerUserId],
  );

  const selectedVisit = selected.visit;
  const { selectAttempt, paramsShowing } = useAttemptNavigation({
    run,
    shown,
    params,
    pathname,
    selected:
      selection.kind === "step"
        ? { nodeId: selection.nodeId, visit: selectedVisit }
        : null,
  });

  if (loading || error || !run || !shown || !execution) {
    return <RunPageUnavailable loading={loading} error={error} />;
  }

  const handleStepPageNavigate = (patch: StepPagePatch) => {
    router.replace(
      buildStepPageHref(
        pathname,
        pinSelection(paramsShowing(patch.visit ?? null), selection),
        patch,
      ),
      { scroll: false },
    );
  };

  const handleSelect = (next: StepNavSelection) => {
    setMobileNavOpen(false);
    if (next.kind === "overview") {
      handleStepPageNavigate({ details: RUN_DETAILS });
      return;
    }
    router.replace(buildSelectionHref(pathname, params, next), {
      scroll: false,
    });
  };

  const handleSelectVisit = (visit: NodeVisitContract) => {
    handleSelect(selectionForVisit(stepItems, visit));
  };

  const rerunFrom = (visit: NodeVisitContract | null, scope: RerunScope) =>
    canWriteExecutions && !readOnly && canRerunVisit(run, visit)
      ? () => {
          openRerun(visit, scope);
        }
      : null;
  const rerunBlockedReason = (visit: NodeVisitContract | null) =>
    readOnly
      ? null
      : unsettledRunReason(run, (settled) => canRerunVisit(settled, visit));

  const showLatest = () => {
    selectAttempt(latestAttemptNumber(run));
  };
  const attemptPicker = (place: "run header" | "step bar") => (
    <RunAttemptPicker
      place={place}
      run={run}
      row={runRow.run}
      shownNumber={shown.number}
      viewerUserId={viewerUserId}
      onSelect={selectAttempt}
    />
  );

  const selectedStep = selected.step;
  const nextStartedAt = conversationCutOff(run, shown.number, selectedVisit);
  const selectedVisitId = selectedVisit?.id ?? null;
  const stepsNav = (
    <VisitTimeline
      entries={timeline}
      carried={shown.carried}
      selectedVisitId={selectedVisitId}
      onSelect={(entry) => {
        handleSelectVisit(entry.visit);
      }}
    />
  );
  const selectionLabel =
    selection.kind === "overview"
      ? "Pipeline run"
      : (selectedStep?.title ?? selection.nodeId);
  const runOverview = (
    <ExecutionOverview
      execution={execution}
      version={version}
      versionFailed={version === null}
      steps={stepItems}
      onSelect={handleSelect}
    />
  );

  const mainBanner = (
    <ExecutionMainBanner
      mobileNavOpen={mobileNavOpen}
      onToggleMobileNav={() => {
        setMobileNavOpen((open) => !open);
      }}
      selectionLabel={selectionLabel}
      stepsNav={stepsNav}
      error={actionError}
      failedOverrule={overrule.failedOverrule}
      earlierAttempt={
        readOnly ? { number: shown.number, onShowLatest: showLatest } : null
      }
    />
  );

  const nodeTitle = (nodeId: string) =>
    stepItems.find((item) => item.nodeId === nodeId)?.title ?? nodeId;
  const selectedLaneId = selectedVisit?.laneId ?? null;
  const selectedLane =
    selectedLaneId === null
      ? undefined
      : execution.lanes.find((lane) => lane.id === selectedLaneId);
  const headerStep = selectedStep
    ? buildHeaderStep({
        step: selectedStep,
        lane: selectedLane
          ? laneLabel(execution, selectedLane, nodeTitle)
          : null,
        status: selected.status,
        visit: selectedVisit,
        href: buildStepPageHref(pathname, pinSelection(params, selection), {
          visit: selectedVisit?.id ?? null,
          details: null,
        }),
        onRerun: rerunFrom(selectedVisit, "from-here"),
        rerunBlockedReason: rerunBlockedReason(selectedVisit),
      })
    : null;
  const firstVisit = startVisit(run);
  const canRerunSteps = isMember && canWriteExecutions && !readOnly;
  const stepActions = canRerunSteps
    ? stepRerunActions(headerStep, isMutating)
    : [];
  const renderStepMenu = (pageActions: readonly StepMenuAction[]) =>
    headerStep ? (
      <StepActionsMenu
        visit={headerStep.visit}
        actions={[...stepActions, ...pageActions]}
        href={headerStep.href}
        viewerUserId={viewerUserId}
      />
    ) : null;

  const runHeader = (
    <ExecutionDetailHeader
      run={row}
      viewerUserId={viewerUserId}
      stepsSoFar={stepsSoFar(execution)}
      placesAtOnce={placesAtOnce(execution)}
      fallbackTitle={workItem?.title ?? definition?.name ?? "Pipeline run"}
      attemptPicker={attemptPicker("run header")}
      detailsOpen={detailsOpen}
      onToggleDetails={() => {
        handleStepPageNavigate({
          details: detailsOpen ? null : RUN_DETAILS,
        });
      }}
      onRerun={rerunFrom(firstVisit, "all")}
      rerunBlockedReason={rerunBlockedReason(firstVisit)}
      rerunDisabled={isMutating}
      canRerun={canRerunSteps}
      pendingActionLabel={pendingActionLabel}
    />
  );

  return (
    <TaskRunLogsCacheProvider>
      <OverruleProvider value={overrule.context}>
        <RunPageLayout
          scrollRef={mainScrollRef}
          rail={
            <RunRail
              mode={railMode}
              onModeChange={(mode) => {
                router.replace(buildRailHref(pathname, params, mode), {
                  scroll: false,
                });
              }}
              entries={timeline}
              carried={shown.carried}
              selectedVisitId={selectedVisitId}
              onSelectVisit={handleSelectVisit}
              version={version}
              versionFailed={version === null}
              visits={execution.visits}
            />
          }
        >
          {runHeader}
          {selection.kind === "overview" || !selectedStep || !headerStep ? (
            <RunOverviewPane
              banner={mainBanner}
              missingNodeId={
                selection.kind === "step" ? selection.nodeId : null
              }
              overview={runOverview}
            />
          ) : (
            <ExecutionStepPane
              run={run}
              version={version}
              attempt={{
                number: shown.number,
                readOnly,
                nextStartedAt,
                carried: shown.carried,
                picker: attemptPicker("step bar"),
                onShowLatest: showLatest,
              }}
              executionId={executionId}
              step={selectedStep}
              visit={selectedVisit}
              stepItems={stepItems}
              banner={mainBanner}
              view={stepView}
              logFilter={logFilter}
              logsRunNumber={logsRunNumber}
              onNavigate={handleStepPageNavigate}
              scrollRef={mainScrollRef}
              statusStep={headerStep}
              renderStepMenu={renderStepMenu}
              waitControls={waitControls}
              isMutating={isMutating}
              pathname={pathname}
              searchParams={params}
              sendVisitMessage={sendVisitMessage}
              reload={reload}
            />
          )}
        </RunPageLayout>
        <RunDetailsDrawer
          open={detailsOpen}
          onClose={() => {
            handleStepPageNavigate({ details: null });
          }}
          runOverview={runOverview}
        />
        {overrule.dialog}
        {rerunDialog}
      </OverruleProvider>
      {toast}
    </TaskRunLogsCacheProvider>
  );
}
