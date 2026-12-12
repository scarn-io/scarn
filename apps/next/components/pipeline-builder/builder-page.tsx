"use client";

import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Stack,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { isUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { colors } from "@scarn/design-tokens";
import { parseApiError } from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import {
  useProjectPath,
  useProjectRoute,
} from "@/components/project-route-context";
import { machinePresenceHint } from "@/components/machines/machine-presence-hint";
import { useProjectPresence } from "@/components/machines/use-project-presence";
import { CONTENT_MAX_WIDTH } from "@/components/theme-provider";
import { BuilderStart } from "./builder-start";
import { BuilderWorkspace } from "./builder-workspace";
import { findOpenable, useLibrary } from "./use-library";

function builderHref(
  base: string,
  {
    starter,
    session,
    welcome,
    tag,
  }: { starter?: string; session?: string; welcome: boolean; tag?: string },
): string {
  const params = new URLSearchParams();
  if (welcome) params.set("welcome", "1");
  if (tag !== undefined) params.set("tag", tag);
  if (starter !== undefined) params.set("starter", starter);
  if (session !== undefined) params.set("session", session);
  const query = params.toString();
  return query === "" ? base : `${base}?${query}`;
}

/**
 * Opening a builder session: on a starter (`pick`), or on a description
 * (`describe`), which queues the designer's first turn. Then shows it in
 * the workspace.
 */
function useOpenSession(
  projectId: string,
  href: (starter: string | undefined, session: string) => string,
) {
  const router = useRouter();
  const [picking, setPicking] = useState<string | null>(null);
  const [describing, setDescribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = useCallback(
    (
      body: { entryRef: string } | { body: string },
      fallback: string,
      reset: () => void,
    ) => {
      setError(null);
      unwrapTreatyResponse(
        getBrowserScarnApiClient()
          .api.projects({ projectId: parseUuidV7(projectId) })
          .builder.conversations.post(body),
      )
        .then((opened) => {
          router.push(
            href("entryRef" in body ? body.entryRef : undefined, opened.id),
          );
        })
        // eslint-disable-next-line local/no-unknown-parameter-type
        .catch((caught: unknown) => {
          reset();
          setError(parseApiError(caught, fallback));
        });
    },
    [projectId, href, router],
  );
  const pick = useCallback(
    (entryRef: string) => {
      setPicking(entryRef);
      open({ entryRef }, "Couldn't open that entry. Try again.", () => {
        setPicking(null);
      });
    },
    [open],
  );
  const describe = useCallback(
    (body: string) => {
      setDescribing(true);
      open({ body }, "Couldn't start the chat. Try again.", () => {
        setDescribing(false);
      });
    },
    [open],
  );
  return { picking, describing, error, pick, describe };
}

/**
 * The pipeline builder at `/{user}/{project}/pipelines/new`: the start
 * screen, or the workspace on the builder session named by `?session=`
 * (`?starter=` names the library entry it opened on, by ref). `?tag=`
 * filters the start screen's Library. Picking a library entry, or
 * describing a pipeline, opens a session and puts it in the URL, so a
 * reload returns to it. It fills
 * the main area edge to edge; the start screen re-applies the usual centred
 * column. `?welcome=1` (after onboarding) changes the heading.
 */
export function BuilderPage({
  projectId,
  starterKey,
  sessionId,
  welcome,
  tag = null,
  chatPollIntervalsMs,
}: {
  projectId: string;
  starterKey: string | null;
  sessionId: string | null;
  welcome: boolean;
  /** The Library's tag filter, from `?tag=`. */
  tag?: string | null;
  /** How often the workspace reads its chat; tests shorten it. */
  chatPollIntervalsMs?: { active: number; idle: number };
}) {
  const path = useProjectPath();
  const { projectSlug } = useProjectRoute();
  const library = useLibrary(projectId);
  const base = path("pipelines", "new");
  const startHref = builderHref(base, { welcome });
  const tagHref = useCallback(
    (next: string | null) =>
      builderHref(base, { welcome, ...(next === null ? {} : { tag: next }) }),
    [base, welcome],
  );
  const sessionHref = useCallback(
    (starter: string | undefined, session: string) =>
      builderHref(base, { starter, session, welcome }),
    [base, welcome],
  );
  const { picking, describing, error, pick, describe } = useOpenSession(
    projectId,
    sessionHref,
  );
  const presence = machinePresenceHint(useProjectPresence(projectId));

  if (sessionId !== null && isUuidV7(sessionId)) {
    if (starterKey !== null && library.status === "loading") {
      return (
        <Stack sx={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <CircularProgress size={24} aria-label="Loading starter" />
        </Stack>
      );
    }
    const starter = findOpenable(library, starterKey);
    return (
      <BuilderWorkspace
        key={sessionId}
        projectId={projectId}
        sessionId={sessionId}
        starter={starter}
        backHref={startHref}
        presence={presence}
        library={library.status === "loaded" ? library.entries : []}
        {...(chatPollIntervalsMs ? { chatPollIntervalsMs } : {})}
      />
    );
  }

  return (
    <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
      <Box
        sx={{
          maxWidth: CONTENT_MAX_WIDTH,
          mx: "auto",
          px: { xs: 2, md: 4 },
          py: 3,
        }}
      >
        <Stack direction="row" sx={{ alignItems: "center", mb: 1 }}>
          {welcome ? (
            <Typography sx={{ fontSize: 12.5, color: colors.textMuted }}>
              {projectSlug} is set up
            </Typography>
          ) : (
            <Button
              component={NextLink}
              href={path("pipelines")}
              size="small"
              color="inherit"
              startIcon={<ArrowBackIcon sx={{ fontSize: "16px !important" }} />}
              sx={{ color: "text.secondary", ml: -1, px: 1 }}
            >
              Pipelines & Automations
            </Button>
          )}
        </Stack>
        {starterKey !== null &&
        library.status === "loaded" &&
        findOpenable(library, starterKey) === null ? (
          <Alert severity="warning" sx={{ maxWidth: 680, mx: "auto" }}>
            There is no library entry “{starterKey}” to open. Pick one below.
          </Alert>
        ) : null}
        <BuilderStart
          title={
            welcome
              ? "What should it do first?"
              : "What should happen, and when?"
          }
          library={library}
          tag={tag}
          tagHref={tagHref}
          picking={picking}
          describing={describing}
          error={error}
          presence={presence}
          onPick={pick}
          onDescribe={describe}
        />
      </Box>
    </Box>
  );
}

/** Shown in place of the builder to a member without `pipelines:write`. */
export function BuilderNoPermission() {
  const path = useProjectPath();
  return (
    <Box sx={{ maxWidth: 680, mx: "auto", px: { xs: 2, md: 4 }, py: 6 }}>
      <Stack spacing={2} sx={{ alignItems: "flex-start" }}>
        <Typography component="h1" sx={{ fontSize: 20, fontWeight: 600 }}>
          You need permission to edit pipelines
        </Typography>
        <Typography sx={{ fontSize: 14, color: colors.textMuted }}>
          Ask a project admin for a role that can edit pipelines.
        </Typography>
        <Button
          component={NextLink}
          href={path("pipelines")}
          variant="outlined"
        >
          Back to Pipelines & Automations
        </Button>
      </Stack>
    </Box>
  );
}
