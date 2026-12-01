"use client";

/**
 * The result a run submitted, as a card in the step's timeline. Any JSON
 * renders: short values inline, long text clamped with "Show more", arrays and
 * objects as an indented list. A collapsed card is one line that opens on
 * click.
 */

import { Box, ButtonBase, Stack, Typography } from "@mui/material";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { useState } from "react";
import type { AnyJsonValue } from "@scarn/api/frontend-contracts";
import { TextLink } from "./thread-parts";

/** Strings longer than this, or with more lines than `CLAMP_LINES`, clamp. */
const CLAMP_CHARS = 280;
const CLAMP_LINES = 4;

type JsonObject = { [key: string]: AnyJsonValue };

const isObject = (value: AnyJsonValue): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isScalar = (value: AnyJsonValue): boolean =>
  value === null || typeof value !== "object";

const scalarText = (value: AnyJsonValue): string => {
  if (value === null) return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
};

const needsClamp = (text: string): boolean =>
  text.length > CLAMP_CHARS || text.split("\n").length > CLAMP_LINES;

/**
 * The collapsed card's line: its first scalar fields as `key: value`, then a
 * count of the rest.
 */
export function findingsSummary(result: AnyJsonValue, max = 3): string {
  if (!isObject(result)) {
    if (Array.isArray(result)) return `${String(result.length)} items`;
    return scalarText(result).replace(/\s+/g, " ");
  }
  const entries = Object.entries(result);
  const shown = entries
    .filter(([, value]) => isScalar(value))
    .slice(0, max)
    .map(([key, value]) => `${key}: ${scalarText(value).replace(/\s+/g, " ")}`);
  const rest = entries.length - shown.length;
  return [...shown, rest > 0 ? `${String(rest)} more` : ""]
    .filter(Boolean)
    .join(" · ");
}

function ClampedText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const clamp = needsClamp(text);
  return (
    <Box>
      <Typography
        variant="body2"
        sx={{
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
          ...(clamp && !open
            ? {
                display: "-webkit-box",
                WebkitLineClamp: CLAMP_LINES,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }
            : {}),
        }}
      >
        {text}
      </Typography>
      {clamp ? (
        <Typography variant="caption" sx={{ color: "text.disabled" }}>
          <TextLink
            onClick={() => {
              setOpen((value) => !value);
            }}
          >
            {open ? "Show less" : "Show more"}
          </TextLink>
        </Typography>
      ) : null}
    </Box>
  );
}

function ScalarValue({ value }: { value: AnyJsonValue }) {
  if (typeof value === "string") return <ClampedText text={value} />;
  return (
    <Typography
      variant="body2"
      sx={{
        fontFamily: "var(--font-mono)",
        color: value === null ? "text.disabled" : "text.primary",
      }}
    >
      {scalarText(value)}
    </Typography>
  );
}

const fieldKeySx = {
  fontFamily: "var(--font-mono)",
  color: "text.secondary",
  flexShrink: 0,
} as const;

/** One `key: value` row; nested values indent under their key. */
function Field({ name, value }: { name: string; value: AnyJsonValue }) {
  if (isScalar(value)) {
    return (
      <Stack direction="row" spacing={1.5} alignItems="baseline">
        <Typography variant="body2" sx={fieldKeySx}>
          {name}
        </Typography>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <ScalarValue value={value} />
        </Box>
      </Stack>
    );
  }
  return (
    <Box>
      <Typography variant="body2" sx={fieldKeySx}>
        {name}
      </Typography>
      <Box sx={{ pl: 2, mt: 0.5, borderLeft: 1, borderColor: "divider" }}>
        <JsonFields value={value} />
      </Box>
    </Box>
  );
}

/** Renders any JSON value as fields: an object's keys, an array's items. */
export function JsonFields({ value }: { value: AnyJsonValue }) {
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      return (
        <Typography variant="body2" sx={{ color: "text.disabled" }}>
          (empty)
        </Typography>
      );
    }
    return (
      <Stack spacing={0.75}>
        {entries.map(([key, entry]) => (
          <Field key={key} name={key} value={entry} />
        ))}
      </Stack>
    );
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return (
        <Typography variant="body2" sx={{ color: "text.disabled" }}>
          (none)
        </Typography>
      );
    }
    return (
      <Stack spacing={0.75}>
        {value.map((item, index) => (
          <Field key={index} name={`${String(index + 1)}.`} value={item} />
        ))}
      </Stack>
    );
  }
  return <ScalarValue value={value} />;
}

export function FindingsCard({
  result,
  defaultOpen,
  onOpenDetails,
}: {
  result: AnyJsonValue;
  /** The latest card starts open; earlier ones start as one line. */
  defaultOpen: boolean;
  onOpenDetails: () => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Box
      data-testid="findings-card"
      data-open={open}
      sx={{ border: 1, borderColor: "divider", borderRadius: 2 }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{
          px: 1.5,
          py: 0.75,
          backgroundColor: "action.hover",
          borderBottom: open ? 1 : 0,
          borderColor: "divider",
          borderRadius: open ? "8px 8px 0 0" : 2,
        }}
      >
        <ButtonBase
          aria-expanded={open}
          onClick={() => {
            setOpen((value) => !value);
          }}
          sx={{
            flex: 1,
            minWidth: 0,
            justifyContent: "flex-start",
            gap: 0.5,
            textAlign: "left",
          }}
        >
          <ChevronRightIcon
            sx={{
              fontSize: 18,
              color: "text.secondary",
              transition: "transform 120ms",
              transform: open ? "rotate(90deg)" : "none",
            }}
          />
          <Typography variant="caption" sx={{ fontWeight: 600 }}>
            Findings
          </Typography>
          {open ? null : (
            <Typography
              variant="caption"
              noWrap
              sx={{ color: "text.secondary", minWidth: 0 }}
            >
              · {findingsSummary(result)}
            </Typography>
          )}
        </ButtonBase>
        <Typography variant="caption" sx={{ flexShrink: 0 }}>
          <TextLink onClick={onOpenDetails}>Open in details</TextLink>
        </Typography>
      </Stack>
      {open ? (
        <Box sx={{ px: 1.5, py: 1.25 }}>
          <JsonFields value={result} />
        </Box>
      ) : null}
    </Box>
  );
}
