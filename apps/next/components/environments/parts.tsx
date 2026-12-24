"use client";

/** Small presentational pieces shared by the Environments page and drawer. */

import { Box, IconButton, Tooltip } from "@mui/material";
import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import type { ReactNode } from "react";
import { useCopyToClipboard } from "@/components/common/copyable-command";

export function Mono({
  children,
  dim,
}: {
  children: ReactNode;
  dim?: boolean;
}) {
  return (
    <Box
      component="span"
      sx={{
        fontFamily: "var(--font-mono)",
        fontSize: 12.5,
        color: dim ? "text.secondary" : "text.primary",
      }}
    >
      {children}
    </Box>
  );
}

/** A read-only code sample with a copy button. */
export function CodeBlock({
  code,
  copyLabel = "Copy code",
}: {
  code: string;
  copyLabel?: string;
}) {
  const { copied, copy } = useCopyToClipboard();

  return (
    <Box sx={{ position: "relative" }}>
      <Box
        component="pre"
        sx={{
          m: 0,
          p: 1.5,
          pr: 6,
          borderRadius: 1.5,
          border: 1,
          borderColor: "divider",
          bgcolor: "action.hover",
          fontFamily: "var(--font-mono)",
          fontSize: 12.5,
          lineHeight: 1.6,
          textAlign: "left",
          overflowX: "auto",
        }}
      >
        <code>{code}</code>
      </Box>
      <Tooltip title={copied ? "Copied" : copyLabel}>
        <IconButton
          size="small"
          aria-label={copyLabel}
          onClick={() => {
            copy(code);
          }}
          sx={{ position: "absolute", top: 6, right: 6 }}
        >
          {copied ? (
            <CheckIcon fontSize="small" />
          ) : (
            <ContentCopyIcon fontSize="small" />
          )}
        </IconButton>
      </Tooltip>
    </Box>
  );
}
