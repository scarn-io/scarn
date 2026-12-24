"use client";

/**
 * The Environments page's details drawer: an environment's spec (runtime,
 * variables, assigned steps) and the `defineEnvironment` code that pushes it.
 * Selection lives in `?environment=`, so closing navigates back to the list.
 */

import {
  Box,
  Link as MuiLink,
  Stack,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import type {
  EnvironmentAssignedStepContract,
  EnvironmentOverviewContract,
} from "@scarn/core/pipeline-definitions/environment/contracts/environment-contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { RightDrawer } from "@/components/common/right-drawer";
import { StatusChip } from "@/components/common/status-chip";
import { formatRelativeTime } from "@/components/executions/format-datetime";
import { formatStartDuration, runtimeLabel } from "./environment-format";
import { environmentSnippet } from "./environment-snippet";
import { CodeBlock, Mono } from "./parts";

type EnvironmentVar = NonNullable<
  EnvironmentOverviewContract["content"]["vars"]
>[number];

const STEP_KIND_LABEL: Record<
  EnvironmentAssignedStepContract["stepKind"],
  string
> = {
  built_in: "Built-in",
  user_defined: "Agent",
  code: "Code",
  mcp_tool: "MCP tool",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack spacing={1} component="section" aria-label={title}>
      <Typography
        component="h3"
        variant="caption"
        color="text.secondary"
        sx={{
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
        }}
      >
        {title}
      </Typography>
      {children}
    </Stack>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box
      sx={{
        flex: 1,
        minWidth: 0,
        border: 1,
        borderColor: "divider",
        borderRadius: 1.5,
        px: 1.5,
        py: 1,
      }}
    >
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body1" sx={{ fontWeight: 600 }}>
        {children}
      </Typography>
    </Box>
  );
}

function None() {
  return (
    <Typography variant="body2" color="text.secondary">
      None
    </Typography>
  );
}

function VarSource({ entry }: { entry: EnvironmentVar }) {
  switch (entry.source) {
    case "value":
      return <Mono dim>{entry.value}</Mono>;
    case "inherit":
      return (
        <StatusChip
          value={entry.secret ? "info" : "default"}
          label={`${entry.secret ? "secret · " : ""}from worker`}
        />
      );
    case "secret":
      return (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Mono dim>{entry.secretName}</Mono>
          <StatusChip value="warning" label="Scarn secret (deprecated)" />
        </Stack>
      );
  }
}

function VarRow({ entry }: { entry: EnvironmentVar }) {
  return (
    <Stack
      direction="row"
      spacing={1}
      sx={{ alignItems: "center", minWidth: 0 }}
    >
      <Mono>{entry.name}</Mono>
      {entry.applies === "agent" ? null : (
        <StatusChip value="default" label={`applies: ${entry.applies}`} />
      )}
      <Box sx={{ flex: 1 }} />
      <Box sx={{ minWidth: 0, overflowWrap: "anywhere", textAlign: "right" }}>
        <VarSource entry={entry} />
      </Box>
    </Stack>
  );
}

function AssignedStepRow({
  step,
  pipelinesPath,
}: {
  step: EnvironmentAssignedStepContract;
  pipelinesPath: string;
}) {
  return (
    <Stack spacing={0.5}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <Mono>{step.stepKey}</Mono>
        <StatusChip value="default" label={STEP_KIND_LABEL[step.stepKind]} />
      </Stack>
      {step.pipelines.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Not in an active pipeline
        </Typography>
      ) : (
        <Stack
          direction="row"
          spacing={1.5}
          useFlexGap
          sx={{ flexWrap: "wrap" }}
        >
          {step.pipelines.map((pipeline) => (
            <MuiLink
              key={pipeline.id}
              component={Link}
              href={`${pipelinesPath}?pipelineDefinitionId=${encodeURIComponent(pipeline.id)}`}
              underline="hover"
              variant="body2"
            >
              {pipeline.name}
            </MuiLink>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function SpecTab({
  environment,
  pipelinesPath,
}: {
  environment: EnvironmentOverviewContract;
  pipelinesPath: string;
}) {
  const runtime = runtimeLabel(environment.content.runtime);
  const vars = environment.content.vars ?? [];

  return (
    <Stack spacing={3}>
      <Section title="Runtime">
        <Stack direction="row" spacing={1} sx={{ alignItems: "baseline" }}>
          <Typography variant="body2" sx={{ minWidth: 96 }}>
            {runtime.kind}
          </Typography>
          {runtime.mono ? (
            <Mono>{runtime.detail}</Mono>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {runtime.detail}
            </Typography>
          )}
        </Stack>
      </Section>
      <Section title={`Variables (${String(vars.length)})`}>
        {vars.length === 0 ? <None /> : null}
        {vars.map((entry) => (
          <VarRow key={entry.name} entry={entry} />
        ))}
      </Section>
      <Section
        title={`Assigned steps (${String(environment.assignedTo.length)})`}
      >
        {environment.assignedTo.length === 0 ? <None /> : null}
        {environment.assignedTo.map((step) => (
          <AssignedStepRow
            key={step.stepKey}
            step={step}
            pipelinesPath={pipelinesPath}
          />
        ))}
      </Section>
    </Stack>
  );
}

function CodeTab({
  environment,
}: {
  environment: EnvironmentOverviewContract;
}) {
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        Environments are defined in code. Change this and run{" "}
        <Mono>scarn pipelines push</Mono>; new runs use v
        {String(environment.latestVersion + 1)}.
      </Typography>
      <CodeBlock
        code={environmentSnippet({
          name: environment.name,
          content: environment.content,
        })}
      />
      <Typography variant="body2" color="text.secondary">
        A step runs in it by naming it:{" "}
        <Mono>environment: {JSON.stringify(environment.name)}</Mono>
      </Typography>
    </Stack>
  );
}

function DrawerBody({
  environment,
  pipelinesPath,
}: {
  environment: EnvironmentOverviewContract;
  pipelinesPath: string;
}) {
  const [tab, setTab] = useState<"spec" | "code">("spec");
  const pusher = environment.updatedBy.username ?? "an unknown user";

  return (
    <Stack spacing={2}>
      {environment.description ? (
        <Typography variant="body2">{environment.description}</Typography>
      ) : null}
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{ alignItems: "center", flexWrap: "wrap" }}
      >
        <Typography variant="body2" color="text.secondary">
          v{environment.latestVersion} pushed by {pusher}{" "}
          {formatRelativeTime(environment.updatedAt)}
        </Typography>
        {environment.chatDefaults ? (
          <StatusChip value="info" label="Chat default" />
        ) : null}
      </Stack>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
        <Stat label="Running now">{environment.stats.runningNow}</Stat>
        <Stat label="Runs, last 7 days">{environment.stats.runs7d}</Stat>
        <Stat label="p50 start">
          {formatStartDuration(environment.stats.p50StartMs)}
        </Stat>
      </Stack>
      <Tabs
        value={tab}
        onChange={(_, value: typeof tab) => {
          setTab(value);
        }}
        sx={{ minHeight: 36 }}
      >
        <Tab value="spec" label="Spec" />
        <Tab value="code" label="Code" />
      </Tabs>
      {tab === "spec" ? (
        <SpecTab environment={environment} pipelinesPath={pipelinesPath} />
      ) : (
        <CodeTab environment={environment} />
      )}
    </Stack>
  );
}

export function EnvironmentDrawer({
  environment,
  basePath,
  pipelinesPath,
}: {
  /** The selected environment; `null` keeps the drawer closed. */
  environment: EnvironmentOverviewContract | null;
  /** The list's path; closing navigates here, dropping `?environment=`. */
  basePath: string;
  /** The project's Pipelines page, which assigned steps link into. */
  pipelinesPath: string;
}) {
  const router = useRouter();

  return (
    <RightDrawer
      open={environment !== null}
      onClose={() => {
        router.push(basePath, { scroll: false });
      }}
      title={environment?.name ?? ""}
    >
      {environment ? (
        <DrawerBody
          key={environment.name}
          environment={environment}
          pipelinesPath={pipelinesPath}
        />
      ) : null}
    </RightDrawer>
  );
}
