"use client";

import { useEffect, useState } from "react";
import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { parseUuidV7, type SetupCodeContract } from "@scarn/api/frontend-contracts";
import { apiErrorCode, parseApiError } from "@/app/_lib/api-error";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import { useCopyToClipboard } from "@/components/common/copyable-command";
import { setupsApi } from "./use-setup";

type CodeState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; files: SetupCodeContract["files"] };

// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
const codeFailure = (error: unknown): string =>
  apiErrorCode(error) === "SETUP_NOTHING_TO_RENDER"
    ? "Nothing to show: this setup no longer owns any definitions."
    : parseApiError(error, "Couldn't render this setup as code.");

function CodeFile({ file }: { file: SetupCodeContract["files"][number] }) {
  const { copied, copy } = useCopyToClipboard();
  return (
    <Stack spacing={0.75} component="section" aria-label={file.path}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography sx={{ fontFamily: "monospace", fontSize: 13 }}>
          {file.path}
        </Typography>
        <Button
          size="small"
          startIcon={copied ? <CheckIcon /> : <ContentCopyIcon />}
          aria-label={`Copy ${file.path}`}
          onClick={() => {
            copy(file.contents);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </Stack>
      <Box
        component="pre"
        sx={{
          m: 0,
          p: 1.5,
          maxHeight: 420,
          overflow: "auto",
          fontFamily: "monospace",
          fontSize: 12.5,
          borderRadius: 1,
          border: 1,
          borderColor: "divider",
          bgcolor: "background.default",
        }}
      >
        {file.contents}
      </Box>
    </Stack>
  );
}

/**
 * View as code: the files that, pushed from a repo, define what the setup
 * owns now, read-only with a Copy button each. A graduated setup or one
 * that can't be written as code shows why instead.
 */
export function SetupCodeDialog({
  projectId,
  setupId,
  onClose,
}: {
  projectId: string;
  setupId: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<CodeState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    unwrapTreatyResponse(
      setupsApi(projectId)({ setupId: parseUuidV7(setupId) }).code.get(),
    )
      .then((data) => {
        if (!cancelled) setState({ status: "loaded", files: data.files });
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: "error", message: codeFailure(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, setupId]);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>View as code</DialogTitle>
      <DialogContent>
        {state.status === "loading" ? (
          <CircularProgress size={20} aria-label="Loading code" />
        ) : state.status === "error" ? (
          <Alert severity="info">{state.message}</Alert>
        ) : (
          <Stack spacing={2.5}>
            {state.files.map((file) => (
              <CodeFile key={file.path} file={file} />
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
