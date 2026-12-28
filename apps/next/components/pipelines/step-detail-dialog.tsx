"use client";

/**
 * The read-only view of a step definition version. Steps are authored in
 * code and pushed with `scarn pipelines push`; the server numbers each
 * version, so this view shows what a version holds and has nothing to save.
 */
import type { StepDefinitionContract } from "@scarn/api/frontend-contracts";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  Typography,
} from "@mui/material";
import { StepDetailConnectors } from "./step-detail-connectors";
import { SectionHeader } from "./step-detail-sections";

const KIND_LABEL: Record<StepDefinitionContract["kind"], string> = {
  built_in: "Built-in",
  user_defined: "Agent",
  code: "Code",
  mcp_tool: "MCP tool",
};

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <Box
      component="pre"
      aria-label={label}
      sx={{
        m: 0,
        p: 1.5,
        maxHeight: 240,
        overflow: "auto",
        bgcolor: "action.hover",
        borderRadius: 1,
        fontFamily: "monospace",
        fontSize: 12,
      }}
    >
      {JSON.stringify(value, null, 2)}
    </Box>
  );
}

function CollapsedJson({ label, value }: { label: string; value: unknown }) {
  return (
    <Box component="details">
      <Typography
        component="summary"
        variant="body2"
        sx={{ cursor: "pointer", mb: 1 }}
      >
        {label}
      </Typography>
      <JsonBlock label={label} value={value} />
    </Box>
  );
}

function Field({ label, children }: { label: string; children: string }) {
  return (
    <Stack spacing={0.25} sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography
        variant="body2"
        sx={{ fontFamily: "monospace", wordBreak: "break-all" }}
      >
        {children}
      </Typography>
    </Stack>
  );
}

function environmentLabel(
  environment: StepDefinitionContract["environment"],
): string {
  if (!environment) return "Repository default";
  if (environment.kind === "named") return `Named: ${environment.name}`;
  const runtime = environment.runtime;
  if (!runtime) return "Repository default";
  if (runtime.kind === "managed") return `Managed: ${runtime.id}`;
  if (runtime.kind === "image") return `Image: ${runtime.ref}`;
  return runtime.kind === "host" ? "Host" : "Repository default";
}

function concurrencyLabel(step: StepDefinitionContract): string {
  const limit = step.concurrency
    ? `max ${String(step.concurrency.max)}, ${String(step.concurrency.waiting)} waiting, per ${step.concurrency.per ?? "workItem"}`
    : "No limit";
  return step.concurrencyGroups.length > 0
    ? `${limit} · groups: ${step.concurrencyGroups.join(", ")}`
    : limit;
}

function ToolCallSection({ step }: { step: StepDefinitionContract }) {
  const toolCall = step.toolCallJson;
  if (!toolCall)
    return <Alert severity="warning">This step has no tool call.</Alert>;
  return (
    <>
      <Stack direction="row" spacing={2}>
        <Field label="Server">{toolCall.server}</Field>
        <Field label="Tool">{toolCall.tool}</Field>
      </Stack>
      <Stack spacing={0.5}>
        <Typography variant="caption" color="text.secondary">
          Args template
        </Typography>
        <JsonBlock label="Args template" value={toolCall.argsTemplate} />
      </Stack>
      <CollapsedJson
        label="Tool input schema"
        value={toolCall.toolSchemas.input}
      />
      {toolCall.toolSchemas.output === null ? (
        <Typography variant="body2" color="text.secondary">
          The tool declares no output schema.
        </Typography>
      ) : (
        <CollapsedJson
          label="Tool output schema"
          value={toolCall.toolSchemas.output}
        />
      )}
    </>
  );
}

function AuthoringNote({ kind }: { kind: StepDefinitionContract["kind"] }) {
  if (kind === "mcp_tool")
    return (
      <Alert severity="info">
        MCP tool steps are authored in code: run <code>scarn mcp pull</code> and
        declare the step with <code>.step()</code> on the server&apos;s handle,
        then push. This view is read-only.
      </Alert>
    );
  return (
    <Alert severity="info">
      Steps are authored in code and published with{" "}
      <code>scarn pipelines push</code>. This view is read-only.
    </Alert>
  );
}

export function StepDetailDialog({
  open,
  step,
  onClose,
}: {
  open: boolean;
  step: StepDefinitionContract | null;
  onClose: () => void;
}) {
  if (!step) return null;
  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center">
          <span>{step.name}</span>
          <Chip label={KIND_LABEL[step.kind]} size="small" variant="outlined" />
        </Stack>
      </DialogTitle>
      <Divider />
      <DialogContent sx={{ pt: 3 }}>
        <Stack spacing={2.5}>
          <AuthoringNote kind={step.kind} />
          {step.description ? (
            <Typography variant="body2" color="text.secondary">
              {step.description}
            </Typography>
          ) : null}
          <Stack direction="row" spacing={2}>
            <Field label="Key">{step.key}</Field>
            <Field label="Version">{String(step.version)}</Field>
            <Field label="Status">{step.status}</Field>
          </Stack>
          <Stack direction="row" spacing={2}>
            <Field label="Origin">{step.origin}</Field>
            <Field label="Git commit">{step.gitCommit ?? "—"}</Field>
            <Field label="Git branch">{step.gitBranch ?? "—"}</Field>
          </Stack>
          <Stack direction="row" spacing={2}>
            <Field label="Environment">
              {environmentLabel(step.environment)}
            </Field>
            <Field label="Repository">{step.repo.mode}</Field>
            <Field label="Concurrency">{concurrencyLabel(step)}</Field>
          </Stack>

          {step.kind === "mcp_tool" ? (
            <>
              <SectionHeader>Tool call</SectionHeader>
              <ToolCallSection step={step} />
            </>
          ) : null}
          {step.prompt ? (
            <>
              <SectionHeader>Agent prompt</SectionHeader>
              <JsonBlock label="Agent prompt" value={step.prompt} />
            </>
          ) : null}
          {step.entrypointJson ? (
            <>
              <SectionHeader>Entrypoint</SectionHeader>
              {"kind" in step.entrypointJson ? (
                <Field label="Package">
                  {`${step.entrypointJson.package}@${step.entrypointJson.resolvedVersion}/${step.entrypointJson.module} → ${step.entrypointJson.factory}()`}
                </Field>
              ) : (
                <Field label="Source file">
                  {step.entrypointJson.sourceFile}
                </Field>
              )}
            </>
          ) : null}

          <SectionHeader>Schemas</SectionHeader>
          <CollapsedJson label="Input schema" value={step.inputSchemaJson} />
          {step.resultSchemaJson === null ? (
            <Typography variant="body2" color="text.secondary">
              No result schema: a conversation step.
            </Typography>
          ) : (
            <CollapsedJson
              label="Result schema"
              value={step.resultSchemaJson}
            />
          )}

          <SectionHeader>Behaviour</SectionHeader>
          <CollapsedJson label="Retry" value={step.retry} />
          <CollapsedJson label="Grants" value={step.grants} />
          <CollapsedJson label="Repository settings" value={step.repo} />

          {step.kind !== "mcp_tool" && step.opencodeMcpJson ? (
            <>
              <SectionHeader>Connectors</SectionHeader>
              <StepDetailConnectors
                projectId={step.projectId}
                servers={step.opencodeMcpJson}
                healthChecks={step.healthChecksJson}
              />
            </>
          ) : null}

          <Stack direction="row" justifyContent="flex-end">
            <Button onClick={onClose}>Close</Button>
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
