"use client";

/** Building blocks of the step page's detail sections. */

import { Box, Typography } from "@mui/material";
import { useState, type ReactNode } from "react";
import { SectionHeader } from "./thread-parts";

function SectionTitle({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "error";
}) {
  return (
    <Typography
      variant="caption"
      component="h3"
      sx={{
        display: "block",
        m: 0,
        mb: 1.25,
        color: tone === "error" ? "error.main" : "text.disabled",
        fontWeight: 600,
        letterSpacing: 0.3,
      }}
    >
      {children}
    </Typography>
  );
}

export function Section({
  title,
  tone,
  children,
}: {
  title: string;
  tone?: "neutral" | "error";
  children: ReactNode;
}) {
  return (
    <Box component="section">
      <SectionTitle tone={tone}>{title}</SectionTitle>
      {children}
    </Box>
  );
}

/** Large evaluation snapshots start collapsed. */
export function CollapsedSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Box component="section">
      <SectionHeader open={open} onToggle={setOpen}>
        {title}
      </SectionHeader>
      {open ? <Box sx={{ mt: 1 }}>{children}</Box> : null}
    </Box>
  );
}

export const Muted = ({ children }: { children: ReactNode }) => (
  <Typography variant="body2" color="text.secondary">
    {children}
  </Typography>
);
