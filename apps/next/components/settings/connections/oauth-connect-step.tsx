"use client";

import { useRef } from "react";
import { Alert, Button, Link, Stack, Typography } from "@mui/material";
import { useRouter } from "next/navigation";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { githubInstallHref, slackInstallHref } from "@/app/_lib/scarn-api-url";
import type { ConnectContext } from "./connection-dialog";
import { DialogHeader } from "./dialog-chrome";
import { useNewTabSignIn } from "./use-new-tab-sign-in";

export function SignInFeedback({
  flow,
  onRetry,
}: {
  flow: ReturnType<typeof useNewTabSignIn>;
  onRetry: () => void;
}) {
  return (
    <>
      {flow.error ? <Alert severity="error">{flow.error}</Alert> : null}
      {flow.status === "connected" ? (
        <Alert severity="success">Connected</Alert>
      ) : null}
      {flow.status === "failed" ? (
        <Alert severity="error">Couldn&apos;t connect</Alert>
      ) : null}
      {flow.status === "waiting" ? (
        <Typography>Finish signing in in the other tab</Typography>
      ) : null}
      {flow.fallbackUrl ? (
        <Link href={flow.fallbackUrl} target="_blank" rel="noopener noreferrer">
          Open sign-in in a new tab
        </Link>
      ) : null}
      {flow.status !== "idle" && flow.status !== "connected" ? (
        <Stack direction="row" spacing={1}>
          <Button
            disabled={flow.busy}
            onClick={() => {
              void flow.check();
            }}
          >
            Check again
          </Button>
          <Button disabled={flow.busy} onClick={onRetry}>
            {flow.status === "failed"
              ? "Try again"
              : "Didn't finish? Try again"}
          </Button>
        </Stack>
      ) : null}
    </>
  );
}

/** GitHub App and Slack installs; credentials and channel selection have separate steps. */
export function OAuthConnectStep({
  projectId,
  returnTo,
  row,
  method,
  onBack,
  onClose,
  onConnected,
}: ConnectContext & { projectId: string; returnTo: string }) {
  const router = useRouter();
  const baseline = useRef<Promise<Set<string>> | null>(null);
  const supported =
    method.type === "popup" &&
    (method.id === "github_app" || method.id === "slack");
  const flow = useNewTabSignIn(async (signal) => {
    const before = await baseline.current;
    if (!before) return "waiting";
    signal.throwIfAborted();
    const { data, error } = await getBrowserScarnApiClient()
      .api.projects({ projectId })
      .integrations.get();
    if (error)
      throw new Error(parseApiError(error, "Couldn't reload the service."));
    if (signal.aborted) return "waiting";
    const installed = data.some(
      (integration) =>
        integration.kind === method.id &&
        !before.has(`${integration.id}:${integration.updatedAt}`),
    );
    router.refresh();
    return installed ? "connected" : "waiting";
  });
  const start = () => {
    if (!supported) return;
    baseline.current = getBrowserScarnApiClient()
      .api.projects({ projectId })
      .integrations.get()
      .then(({ data, error }) => {
        if (error)
          throw new Error(parseApiError(error, "Couldn't reload the service."));
        return new Set(
          data.map(
            (integration) => `${integration.id}:${integration.updatedAt}`,
          ),
        );
      });
    void baseline.current.catch(() => undefined);
    void flow.begin(
      method.id === "slack"
        ? slackInstallHref({ projectId, returnTo })
        : githubInstallHref({ projectId }),
    );
  };
  return (
    <>
      <DialogHeader title={`Connect ${row.label}`} onClose={onClose} />
      <Stack spacing={2} sx={{ p: 3 }}>
        <SignInFeedback flow={flow} onRetry={start} />
        {!supported ? (
          <Alert severity="info">
            This sign-in method is not supported here.
          </Alert>
        ) : null}
        {flow.status === "idle" ? (
          <Button variant="contained" disabled={!supported} onClick={start}>
            Connect
          </Button>
        ) : null}
        {flow.status === "connected" ? (
          <Button onClick={onConnected}>Done</Button>
        ) : (
          <Button color="inherit" onClick={onBack}>
            Back
          </Button>
        )}
      </Stack>
    </>
  );
}
