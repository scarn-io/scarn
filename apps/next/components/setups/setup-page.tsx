"use client";

import { useMemo, useState, type ReactNode } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Link,
  Stack,
  Typography,
} from "@mui/material";
import type { SetupContract, SetupKeyContract } from "@scarn/api/frontend-contracts";
import {
  useHasProjectPermission,
  useIsProjectMember,
  useProjectPath,
} from "@/components/project-route-context";
import { useLibrary } from "@/components/pipeline-builder/use-library";
import { usePipelineDefinitions } from "@/components/pipelines/use-pipeline-definitions";
import { OWNER_LABELS } from "@/components/pipelines/owner-filter";
import {
  ReconfigureDialog,
  SetupActionError,
  UninstallDialog,
  upgradeSetup,
} from "./setup-actions";
import type { SetupActionFailure } from "./setup-action-errors";
import { SetupCodeDialog } from "./setup-code-dialog";
import { useSetup } from "./use-setup";

const KIND_ORDER = ["step", "pipeline", "automation"] as const;
const KIND_LABELS: Record<SetupKeyContract["definitionKind"], string> = {
  step: "Steps",
  pipeline: "Pipelines",
  automation: "Automations",
};
const STATE_LABELS: Record<SetupContract["state"], string | null> = {
  active: null,
  graduating: "Graduating",
  graduated: "Graduated",
};

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box component="section" aria-label={title}>
      <Typography variant="h2" sx={{ fontSize: 15, fontWeight: 600, mb: 1 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function entryText(setup: SetupContract): string {
  if (setup.kind === "library") {
    return `${setup.entryRef} @ ${setup.resolvedVersion}`;
  }
  if (setup.entryRef === null) return "Built from scratch";
  return setup.resolvedVersion === null
    ? `Forked from ${setup.entryRef}`
    : `Forked from ${setup.entryRef} @ ${setup.resolvedVersion}`;
}

function OwnedKeys({
  keys,
  pipelineHref,
}: {
  keys: SetupKeyContract[];
  pipelineHref: (key: string) => string | null;
}) {
  const owned = keys.filter((key) => key.ownedUntil === null);
  if (owned.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        Owns nothing now.
      </Typography>
    );
  }
  return (
    <Stack spacing={1.5}>
      {KIND_ORDER.map((kind) => {
        const ofKind = owned.filter((key) => key.definitionKind === kind);
        if (ofKind.length === 0) return null;
        return (
          <Box key={kind}>
            <Typography variant="body2" color="text.secondary">
              {KIND_LABELS[kind]}
            </Typography>
            <Box component="ul" aria-label={KIND_LABELS[kind]} sx={{ m: 0, pl: 2.5 }}>
              {ofKind.map((key) => {
                const href = kind === "pipeline" ? pipelineHref(key.key) : null;
                return (
                  <li key={key.key}>
                    {href === null ? (
                      <Typography component="span" sx={{ fontFamily: "monospace", fontSize: 13 }}>
                        {key.key}
                      </Typography>
                    ) : (
                      <Link component={NextLink} href={href} sx={{ fontFamily: "monospace", fontSize: 13 }}>
                        {key.key}
                      </Link>
                    )}
                  </li>
                );
              })}
            </Box>
          </Box>
        );
      })}
    </Stack>
  );
}

function History({ keys }: { keys: SetupKeyContract[] }) {
  return (
    <Box component="ul" aria-label="History" sx={{ m: 0, pl: 2.5 }}>
      {keys.map((key) => (
        <li key={`${key.definitionKind}:${key.key}`}>
          <Typography variant="body2" component="span">
            {key.definitionKind}{" "}
            <Box component="span" sx={{ fontFamily: "monospace" }}>
              {key.key}
            </Box>
            {" · "}since {formatDate(key.ownedSince)}
            {key.ownedUntil === null
              ? " · owned now"
              : ` · now in git since ${formatDate(key.ownedUntil)}`}
          </Typography>
        </li>
      ))}
    </Box>
  );
}

type Dialog = "reconfigure" | "uninstall" | "code" | null;

/**
 * A setup's page (setups-and-library decision 29): what it owns, its entry,
 * version, options and history, with Reconfigure, Upgrade, View as code and
 * Uninstall. A breadcrumb leads back to Pipelines.
 */
export function SetupPage({
  projectId,
  setupKey,
}: {
  projectId: string;
  setupKey: string;
}) {
  const path = useProjectPath();
  const router = useRouter();
  const isMember = useIsProjectMember();
  const canWrite = useHasProjectPermission("pipelines:write");
  const canManage = isMember && canWrite;
  const { state, replace } = useSetup(projectId, setupKey);
  const library = useLibrary(projectId);
  const definitions = usePipelineDefinitions(projectId, false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [upgrading, setUpgrading] = useState(false);
  const [failure, setFailure] = useState<SetupActionFailure | null>(null);

  const pipelineIds = useMemo(
    () =>
      new Map(
        definitions.status === "loaded"
          ? definitions.definitions.map((each) => [each.key, each.id])
          : [],
      ),
    [definitions],
  );
  const pipelineHref = (key: string) => {
    const id = pipelineIds.get(key);
    return id === undefined
      ? null
      : `${path("pipelines")}?pipelineDefinitionId=${encodeURIComponent(id)}`;
  };

  const breadcrumb = (
    <Typography
      component="nav"
      aria-label="Breadcrumb"
      variant="body2"
      sx={{ display: "flex", gap: 1, color: "text.secondary", mb: 1 }}
    >
      <Link component={NextLink} href={path("pipelines")} color="inherit" underline="hover">
        ← Pipelines
      </Link>
      <Box component="span" aria-hidden sx={{ color: "text.disabled" }}>
        ›
      </Box>
      <span>{setupKey}</span>
    </Typography>
  );

  if (state.status !== "loaded") {
    return (
      <Box>
        {breadcrumb}
        {state.status === "loading" ? (
          <CircularProgress size={20} aria-label="Loading setup" />
        ) : (
          <Alert severity={state.status === "notFound" ? "info" : "error"}>
            {state.status === "notFound"
              ? `No setup is called ${setupKey}.`
              : state.message}
          </Alert>
        )}
      </Box>
    );
  }

  const { setup } = state;
  const stateLabel =
    setup.archivedAt === null ? STATE_LABELS[setup.state] : "Uninstalled";
  const active = setup.state === "active" && setup.archivedAt === null;

  const upgrade = async () => {
    setUpgrading(true);
    setFailure(null);
    const result = await upgradeSetup(setup);
    setUpgrading(false);
    if (result.ok) replace(result.setup);
    else setFailure(result.failure);
  };

  return (
    <Box>
      {breadcrumb}
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        justifyContent="space-between"
        alignItems={{ xs: "flex-start", md: "center" }}
        sx={{ mb: 3 }}
      >
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="h1" sx={{ fontSize: "1.25rem", fontWeight: 600 }}>
            {setup.key}
          </Typography>
          <Chip size="small" variant="outlined" color="primary" label={OWNER_LABELS[setup.kind]} />
          {stateLabel === null ? null : (
            <Chip size="small" variant="outlined" color="warning" label={stateLabel} />
          )}
          {setup.upgradeAvailable ? (
            <Chip size="small" variant="outlined" color="info" label="Upgrade available" />
          ) : null}
        </Stack>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button
            size="small"
            variant="outlined"
            onClick={() => {
              setDialog("code");
            }}
          >
            View as code
          </Button>
          {canManage && setup.kind === "library" && active ? (
            <Button
              size="small"
              variant="outlined"
              onClick={() => {
                setDialog("reconfigure");
              }}
            >
              Reconfigure
            </Button>
          ) : null}
          {canManage && setup.upgradeAvailable ? (
            <Button
              size="small"
              variant="outlined"
              disabled={upgrading}
              onClick={() => {
                void upgrade();
              }}
            >
              Upgrade
            </Button>
          ) : null}
          {canManage && setup.archivedAt === null ? (
            <Button
              size="small"
              variant="outlined"
              color="error"
              onClick={() => {
                setDialog("uninstall");
              }}
            >
              Uninstall
            </Button>
          ) : null}
        </Stack>
      </Stack>

      <Stack spacing={3}>
        {failure === null ? null : <SetupActionError failure={failure} />}
        <Section title={setup.kind === "library" ? "Entry and version" : "Origin"}>
          <Typography variant="body2" sx={{ fontFamily: "monospace" }}>
            {entryText(setup)}
          </Typography>
        </Section>
        <Section title="What it owns">
          <OwnedKeys keys={setup.keys} pipelineHref={pipelineHref} />
        </Section>
        {setup.kind === "library" ? (
          <Section title="Options">
            <Box
              component="pre"
              aria-label="Options JSON"
              sx={{
                m: 0,
                p: 1.5,
                fontFamily: "monospace",
                fontSize: 12.5,
                borderRadius: 1,
                border: 1,
                borderColor: "divider",
                overflow: "auto",
              }}
            >
              {JSON.stringify(setup.options, null, 2)}
            </Box>
          </Section>
        ) : null}
        <Section title="History">
          <History keys={setup.keys} />
        </Section>
        {/* Move to source control goes here once it exists. */}
      </Stack>

      {dialog === "code" ? (
        <SetupCodeDialog
          projectId={projectId}
          setupId={setup.id}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === "reconfigure" && setup.kind === "library" ? (
        <ReconfigureDialog
          setup={setup}
          library={library}
          onClose={() => {
            setDialog(null);
          }}
          onDone={(next) => {
            replace(next);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === "uninstall" ? (
        <UninstallDialog
          setup={setup}
          onClose={() => {
            setDialog(null);
          }}
          onDone={() => {
            router.push(path("pipelines"));
          }}
        />
      ) : null}
    </Box>
  );
}
