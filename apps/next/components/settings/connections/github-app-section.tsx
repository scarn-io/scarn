"use client";

import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  InputBase,
  Link,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import type { ConnectMethod, GitHubAppView } from "./connection-types";
import {
  filterGitHubAppEntries,
  githubAppEntries,
  type GitHubAppAccessFilter,
} from "./github-app-entries";
import { plural } from "./row-helpers";

const CHIP_SX = { height: 20, fontSize: 11, borderRadius: 1 } as const;

const permissionText = (permissions: GitHubAppView["missingPermissions"]) =>
  permissions
    .map(({ permission, level }) => `${permission} (${level})`)
    .join(", ");

/**
 * The GitHub App dialog's own content: sign-in, pending permissions, what
 * else the App does, every webhook and operation, and what uses it.
 */
export function GitHubAppSection({
  view,
  installMethod,
  canWrite,
  offerInstall = false,
  onConnect,
}: {
  view: GitHubAppView;
  installMethod: ConnectMethod | undefined;
  canWrite: boolean;
  /** Not installed, yet the generic card shows no Connect button (a token stands in). */
  offerInstall?: boolean;
  onConnect: (method: ConnectMethod) => void;
}) {
  const installed = view.installations.length > 0;
  return (
    <Stack spacing={1.5} sx={{ mt: 1.5 }}>
      {!installed && offerInstall && canWrite && installMethod ? (
        <Button
          size="small"
          variant="contained"
          onClick={() => {
            onConnect(installMethod);
          }}
        >
          Install the GitHub App
        </Button>
      ) : null}
      {installed ? (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
          {view.installations.map((installation) =>
            installation.settingsUrl ? (
              <Button
                key={installation.installationId}
                size="small"
                variant="outlined"
                href={installation.settingsUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {view.installations.length > 1
                  ? `Manage installation ${installation.installationId} on GitHub`
                  : "Manage the App on GitHub"}
              </Button>
            ) : null,
          )}
          {canWrite && installMethod ? (
            <Button
              size="small"
              onClick={() => {
                onConnect(installMethod);
              }}
            >
              Install on another account
            </Button>
          ) : null}
        </Stack>
      ) : null}
      {view.installations
        .filter((installation) => installation.missingPermissions.length)
        .map((installation) => (
          <Alert
            key={installation.installationId}
            severity="warning"
            variant="outlined"
          >
            Waiting for approval:{" "}
            {permissionText(installation.missingPermissions)}. An owner of the
            GitHub account must approve them before the operations below that
            need them work.{" "}
            {installation.settingsUrl ? (
              <Link
                href={installation.settingsUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Review
              </Link>
            ) : null}
          </Alert>
        ))}
      <Typography variant="body2" color="text.secondary">
        {view.also}
      </Typography>
      <EntryList view={view} />
      <UsedBy usedBy={view.usedBy} installed={installed} />
    </Stack>
  );
}

function EntryList({ view }: { view: GitHubAppView }) {
  const [query, setQuery] = useState("");
  const [access, setAccess] = useState<GitHubAppAccessFilter>("all");
  const entries = githubAppEntries(view.missingPermissions);
  const shown = filterGitHubAppEntries(entries, query, access);
  return (
    <Box
      component="section"
      aria-label="Webhooks and operations"
      sx={{ border: 1, borderColor: "divider", borderRadius: 1.5 }}
    >
      <Stack
        spacing={1}
        sx={{ px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}
      >
        <Typography variant="subtitle2">
          {plural(view.webhookCount, "webhook")} ·{" "}
          {plural(view.operationCount, "operation")}
        </Typography>
        <Stack direction="row" alignItems="center" spacing={1}>
          <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
          <InputBase
            placeholder="Search webhooks and operations"
            inputProps={{ "aria-label": "Search webhooks and operations" }}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            sx={{ flex: 1, fontSize: 14 }}
          />
        </Stack>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={access}
          aria-label="Access"
          onChange={(_, value: GitHubAppAccessFilter | null) => {
            if (value) setAccess(value);
          }}
          sx={{
            "& .MuiToggleButton-root": {
              textTransform: "none",
              py: 0.25,
              px: 1.25,
              fontSize: 13,
            },
          }}
        >
          <ToggleButton value="all">All</ToggleButton>
          <ToggleButton value="read">Read</ToggleButton>
          <ToggleButton value="write">Write</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Stack
        component="ul"
        spacing={1}
        sx={{
          listStyle: "none",
          m: 0,
          px: 1.5,
          py: 1,
          maxHeight: 280,
          overflowY: "auto",
        }}
      >
        {shown.map((entry) => (
          <Stack
            component="li"
            key={`${entry.kind}:${entry.name}`}
            aria-label={entry.name}
            spacing={0.25}
          >
            <Stack
              direction="row"
              spacing={0.75}
              alignItems="center"
              useFlexGap
              sx={{ flexWrap: "wrap" }}
            >
              <Chip
                size="small"
                variant="outlined"
                label={entry.method ?? "Webhook"}
                sx={CHIP_SX}
              />
              <Typography variant="body2" fontFamily="monospace">
                {entry.name}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ flex: 1, textAlign: "right" }}
              >
                {entry.permission}: {entry.level}
              </Typography>
              {entry.needsApproval ? (
                <Chip
                  size="small"
                  color="warning"
                  label="Needs approval"
                  sx={CHIP_SX}
                />
              ) : null}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {entry.description}
            </Typography>
          </Stack>
        ))}
        {shown.length === 0 ? (
          <Typography component="li" variant="body2" color="text.secondary">
            No webhook or operation matches.
          </Typography>
        ) : null}
      </Stack>
    </Box>
  );
}

function UsedBy({
  usedBy,
  installed,
}: {
  usedBy: GitHubAppView["usedBy"];
  installed: boolean;
}) {
  const used = usedBy.automations.length + usedBy.steps.length > 0;
  return (
    <Stack component="section" aria-label="Used by" spacing={0.5}>
      <Typography variant="subtitle2">Used by</Typography>
      {!used ? (
        <Typography variant="body2" color="text.secondary">
          {installed
            ? "No automation or step uses the GitHub App yet."
            : "Install the App to start automations on GitHub events."}
        </Typography>
      ) : (
        <Box
          component="ul"
          sx={{ pl: 2.5, my: 0, "& li": { typography: "body2" } }}
        >
          {usedBy.automations.map((automation) => (
            <li key={`automation:${automation.key}`}>
              Automation: {automation.title}
            </li>
          ))}
          {usedBy.steps.map((step) => (
            <li key={`step:${step.key}`}>
              Step: {step.name} ({step.key})
            </li>
          ))}
        </Box>
      )}
    </Stack>
  );
}
