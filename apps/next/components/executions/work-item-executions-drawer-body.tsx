"use client";

import {
  apiErrorCode,
  apiErrorMeta,
  parseApiError,
} from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import type {
  AnyJsonObject,
  PipelineDefinitionContract,
  WorkItemContract,
} from "@scarn/api/frontend-contracts";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
} from "@mui/material";
import { useMemo, useState, useTransition } from "react";
import { ExecutionsList } from "./executions-list";
import type { WorkItemExecutionsData } from "./use-work-item-executions";

const hasInputSchema = (definition: PipelineDefinitionContract | undefined) =>
  definition?.currentVersion?.definition["inputSchema"] !== undefined;

/** The JSON object typed into the input box; `{}` when blank. */
export const parseRunInput = (
  text: string,
): { input: AnyJsonObject } | { error: string } => {
  if (text.trim() === "") return { input: {} };
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? { input: value as AnyJsonObject }
      : { error: "The input must be a JSON object." };
  } catch {
    return { error: "The input isn't valid JSON." };
  }
};

/** The 422 `PIPELINE_RUN_INPUT_INVALID` problems, one line each. */
// eslint-disable-next-line local/no-unknown-parameter-type
const inputProblemsOf = (error: unknown): string[] => {
  if (apiErrorCode(error) !== "PIPELINE_RUN_INPUT_INVALID") return [];
  const problems: unknown = apiErrorMeta(error)?.["problems"];
  return Array.isArray(problems)
    ? (problems as unknown[]).flatMap((problem) =>
        problem !== null &&
        typeof problem === "object" &&
        "message" in problem &&
        typeof problem.message === "string"
          ? [problem.message]
          : [],
      )
    : [];
};

/**
 * "New pipeline execution" button; opens a dialog to pick and run a
 * pipeline, about `workItem` when given. A pipeline that declares an
 * `inputSchema` takes its input as a JSON object.
 */
export function NewExecutionButton({
  projectId,
  workItem = null,
  data,
}: {
  projectId: string;
  workItem?: WorkItemContract | null;
  data: WorkItemExecutionsData;
}) {
  const apiClient = useMemo(() => getBrowserScarnApiClient(), []);
  const { definitions, loading, refresh } = data;

  const activeDefinitions = useMemo(
    () =>
      definitions.filter(
        (definition) =>
          definition.archivedAt === null && definition.currentVersion !== null,
      ),
    [definitions],
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedDefinitionId, setSelectedDefinitionId] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [inputText, setInputText] = useState("");
  const [inputProblems, setInputProblems] = useState<string[]>([]);
  const [isPending, startTransition] = useTransition();
  const takesInput = hasInputSchema(
    activeDefinitions.find(
      (definition) => definition.id === selectedDefinitionId,
    ),
  );

  const openDialog = () => {
    setDialogError("");
    setInputText("");
    setInputProblems([]);
    setSelectedDefinitionId(activeDefinitions[0]?.id ?? "");
    setDialogOpen(true);
  };

  const closeDialog = () => {
    if (isPending) return;
    setDialogOpen(false);
  };

  const handleCreate = () => {
    if (!selectedDefinitionId) {
      setDialogError("Select a pipeline to run.");
      return;
    }
    const parsed = takesInput ? parseRunInput(inputText) : { input: {} };
    if ("error" in parsed) {
      setDialogError(parsed.error);
      return;
    }

    startTransition(async () => {
      setDialogError("");
      setInputProblems([]);
      try {
        await unwrapTreatyResponse(
          apiClient.api["pipeline-executions"].post({
            projectId: parseUuidV7(projectId),
            ...(workItem === null
              ? {}
              : { workItemId: parseUuidV7(workItem.id) }),
            pipelineDefinitionId: parseUuidV7(selectedDefinitionId),
            ...(takesInput ? { input: parsed.input } : {}),
          }),
        );
        setDialogOpen(false);
        await refresh();
      } catch (createError) {
        setInputProblems(inputProblemsOf(createError));
        setDialogError(
          createError instanceof Error
            ? createError.message
            : parseApiError(createError, "Failed to create pipeline execution"),
        );
      }
    });
  };

  return (
    <>
      <Button
        variant="contained"
        size="small"
        onClick={openDialog}
        disabled={loading || activeDefinitions.length === 0}
      >
        New
      </Button>
      <Dialog open={dialogOpen} onClose={closeDialog} maxWidth="sm" fullWidth>
        <DialogTitle>New pipeline execution</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {dialogError ? (
              <Alert severity="error">
                {dialogError}
                {inputProblems.length > 0 ? (
                  <Box component="ul" sx={{ m: 0, pl: 2 }}>
                    {inputProblems.map((problem) => (
                      <li key={problem}>{problem}</li>
                    ))}
                  </Box>
                ) : null}
              </Alert>
            ) : null}
            <FormControl fullWidth>
              <InputLabel id="new-execution-pipeline-select">
                Pipeline
              </InputLabel>
              <Select
                labelId="new-execution-pipeline-select"
                label="Pipeline"
                value={selectedDefinitionId}
                onChange={(event) => {
                  setSelectedDefinitionId(event.target.value);
                }}
                disabled={isPending}
              >
                {activeDefinitions.map((definition) => (
                  <MenuItem key={definition.id} value={definition.id}>
                    {definition.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            {takesInput ? (
              <TextField
                label="Input (JSON)"
                placeholder="{}"
                multiline
                minRows={4}
                value={inputText}
                onChange={(event) => {
                  setInputText(event.target.value);
                }}
                disabled={isPending}
                slotProps={{
                  htmlInput: { sx: { fontFamily: "monospace" } },
                }}
              />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={isPending}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleCreate}
            disabled={isPending || !selectedDefinitionId}
          >
            {isPending ? "Creating…" : "Create"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** The scrollable executions list rendered inside the drawer. */
export function WorkItemExecutionsDrawerBody({
  workItem,
  data,
  onNavigate,
}: {
  workItem: WorkItemContract;
  data: WorkItemExecutionsData;
  /** Called when a row navigates away (used to close the drawer). */
  onNavigate?: () => void;
}) {
  // Already scoped to this work item by the server, newest first.
  const { executions, definitionsById, loading, error } = data;

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error) {
    return (
      <Box sx={{ p: 1 }}>
        <Alert severity="error">{error}</Alert>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        border: 1,
        borderColor: "divider",
        borderRadius: 2,
        overflow: "hidden",
      }}
    >
      <ExecutionsList
        executions={executions}
        definitionsById={definitionsById}
        from={`work-item:${workItem.id}`}
        onNavigate={onNavigate}
      />
    </Box>
  );
}
