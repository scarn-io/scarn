"use client";

/**
 * "Needs approval": what a connection to a project connector was approved
 * for next to what connecting again would copy from the connector's current
 * definition (plan decision 16). Only the parts that decide where a secret
 * or grant goes are shown, and only the ones that differ.
 */
import { useEffect, useState } from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import type {
  ConnectorDefinitionChangeContract,
  ConnectorDefinitionCopyContract,
} from "@scarn/api/frontend-contracts";
import { parseApiError } from "@/app/_lib/api-error";
import { mcpConnection } from "./mcp-connection-client";

export type DefinitionDifference = {
  label: string;
  before: string;
  after: string;
};

const NONE = "(none)";

const headersText = (headers: Record<string, string> | null) =>
  headers && Object.keys(headers).length
    ? Object.entries(headers)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, value]) => `${name}: ${value}`)
        .join("\n")
    : NONE;

const listText = (items: readonly string[] | null) =>
  items?.length ? items.join(", ") : NONE;

const clientText = (client: ConnectorDefinitionCopyContract["client"]) =>
  client ? `${client.clientId} (${client.redirectUri})` : "Registered by Scarn";

/** Each part of the definition that differs, in the order a reviewer reads them. */
export function definitionDifferences(
  before: ConnectorDefinitionCopyContract,
  after: ConnectorDefinitionCopyContract,
): DefinitionDifference[] {
  const parts: DefinitionDifference[] = [
    { label: "URL", before: before.url, after: after.url },
    {
      label: "Headers",
      before: headersText(before.headers),
      after: headersText(after.headers),
    },
    {
      label: "Fields",
      before: listText(before.fields),
      after: listText(after.fields),
    },
    {
      label: "Scopes",
      before: listText(before.scopes),
      after: listText(after.scopes),
    },
    {
      label: "Client",
      before: clientText(before.client),
      after: clientText(after.client),
    },
  ];
  return parts.filter((part) => part.before !== part.after);
}

type LoadState =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "loaded"; change: ConnectorDefinitionChangeContract };

export function DefinitionChangeView({
  change,
}: {
  change: ConnectorDefinitionChangeContract;
}) {
  if (!change.after) {
    return (
      <Alert severity="warning">
        {change.afterProblem ??
          "The connector's current definition can't be used for this connection."}
      </Alert>
    );
  }
  const differences = definitionDifferences(change.before, change.after);
  return (
    <Stack spacing={1} aria-label="Definition change">
      <Typography variant="body2">
        Connecting again approves these changes from the project&apos;s code:
      </Typography>
      {differences.length ? (
        differences.map((difference) => (
          <Box
            key={difference.label}
            sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1 }}
          >
            <Typography variant="caption" sx={{ fontWeight: 600 }}>
              {difference.label}
            </Typography>
            <Typography
              variant="body2"
              component="pre"
              sx={{ m: 0, whiteSpace: "pre-wrap", wordBreak: "break-all" }}
            >
              <Box component="span" sx={{ color: "error.main" }}>
                Before: {difference.before}
              </Box>
              {"\n"}
              <Box component="span" sx={{ color: "success.main" }}>
                After: {difference.after}
              </Box>
            </Typography>
          </Box>
        ))
      ) : (
        <Typography variant="body2" color="text.secondary">
          Nothing that needs approval differs any more.
        </Typography>
      )}
    </Stack>
  );
}

/** Loads and shows the definition change for one `connector_definition_changed` connection. */
export function ConnectorDefinitionChange({
  projectId,
  connectionId,
}: {
  projectId: string;
  connectionId: string;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    const load = async () => {
      const fallback = "Couldn't load what changed.";
      try {
        const { data, error } = await mcpConnection(projectId, connectionId)[
          "definition-change"
        ].get();
        if (cancelled) return;
        setState(
          error
            ? { kind: "failed", message: parseApiError(error, fallback) }
            : { kind: "loaded", change: data },
        );
      } catch {
        if (!cancelled) setState({ kind: "failed", message: fallback });
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [projectId, connectionId, attempt]);
  if (state.kind === "loading")
    return <Typography variant="body2">Loading what changed…</Typography>;
  if (state.kind === "failed")
    return (
      <Alert severity="warning">
        {state.message}
        <Button
          size="small"
          onClick={() => {
            setAttempt((value) => value + 1);
          }}
        >
          Retry
        </Button>
      </Alert>
    );
  return <DefinitionChangeView change={state.change} />;
}
