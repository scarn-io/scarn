"use client";

import { useEffect, useState } from "react";
import NextLink from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Alert,
  Breadcrumbs,
  Button,
  Chip,
  Link,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { PageHeader } from "@/components/page-header";
import {
  useProjectPath,
  useHasProjectPermission,
  useIsProjectMember,
} from "@/components/project-route-context";
import { taskRunPath } from "@/components/runs/task-run-path";
import { RecordList } from "@/components/common/record-list/record-list";
import { RecordListRow } from "@/components/common/record-list/record-list-row";
import { RecordListEmpty } from "@/components/common/record-list/record-list-empty";
import { formatDateTime } from "@/components/executions/format-datetime";
import {
  loadProjectDeliveries,
  type ProjectDeliveries,
} from "@/components/integrations/project-event-api";

export function deliveryFilters(
  params: URLSearchParams,
): Parameters<typeof loadProjectDeliveries>[1] {
  const source = params.get("source");
  const status = params.get("status");
  const event = params.get("event")?.trim().slice(0, 200);
  const offset = Number(params.get("offset") ?? 0);
  return {
    ...(source === "github" || source === "slack" ? { source } : {}),
    ...(status === "received" || status === "processed" || status === "failed"
      ? { status }
      : {}),
    ...(event ? { event } : {}),
    offset:
      Number.isInteger(offset) && offset >= 0 && offset <= 10000 ? offset : 0,
  };
}

export function deliveryQuery(
  params: URLSearchParams,
  key: string,
  value: string,
) {
  const next = new URLSearchParams(params);
  if (value) next.set(key, value);
  else next.delete(key);
  if (key !== "offset") next.delete("offset");
  return next.toString();
}

export function ProjectDeliveriesPanel({ projectId }: { projectId: string }) {
  const buildPath = useProjectPath();
  const isMember = useIsProjectMember();
  const canRead = useHasProjectPermission("executions:read");
  const allowed = isMember && canRead;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const queryString = search.toString();
  const filters = deliveryFilters(new URLSearchParams(queryString));
  const [reloads, setReloads] = useState(0);
  const requestKey = `${projectId}?${queryString}`;
  const [state, setState] = useState<{
    key: string;
    data?: ProjectDeliveries;
    error?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    setState(null);
    void loadProjectDeliveries(
      projectId,
      deliveryFilters(new URLSearchParams(queryString)),
    ).then(
      (data) => {
        if (!cancelled) setState({ key: requestKey, data });
      },
      () => {
        if (!cancelled) setState({ key: requestKey, error: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [allowed, projectId, queryString, requestKey, reloads]);
  const current = state?.key === requestKey ? state : null;
  const changeFilter = (key: string, value: string) => {
    const query = deliveryQuery(new URLSearchParams(queryString), key, value);
    router.push(`${pathname}${query ? `?${query}` : ""}`);
  };
  const pageHref = (offset: number) =>
    `${pathname}?${deliveryQuery(new URLSearchParams(queryString), "offset", String(offset))}`;

  if (!allowed)
    return (
      <Alert severity="info">
        Deliveries are available to project members with permission to read
        runs.
      </Alert>
    );
  return (
    <Stack spacing={2}>
      <Breadcrumbs aria-label="Breadcrumb">
        <Link component={NextLink} href={buildPath("settings", "connections")}>
          Settings
        </Link>
        <Typography color="text.primary" aria-current="page">
          Deliveries
        </Typography>
      </Breadcrumbs>
      <PageHeader
        title="Deliveries"
        description="Recent inbound events and the automation decisions recorded for this project."
      />
      <Stack
        direction="row"
        spacing={1}
        flexWrap="wrap"
        useFlexGap
        alignItems="center"
        role="group"
        aria-label="Delivery filters"
      >
        <TextField
          select
          size="small"
          label="Source"
          value={filters.source ?? ""}
          onChange={(event) => {
            changeFilter("source", event.target.value);
          }}
          sx={{ minWidth: 150 }}
        >
          <MenuItem value="">Any source</MenuItem>
          <MenuItem value="github">GitHub</MenuItem>
          <MenuItem value="slack">Slack</MenuItem>
        </TextField>
        <TextField
          select
          size="small"
          label="Status"
          value={filters.status ?? ""}
          onChange={(event) => {
            changeFilter("status", event.target.value);
          }}
          sx={{ minWidth: 150 }}
        >
          <MenuItem value="">Any status</MenuItem>
          {["received", "processed", "failed"].map((status) => (
            <MenuItem key={status} value={status}>
              {status}
            </MenuItem>
          ))}
        </TextField>
        <Stack
          component="form"
          direction="row"
          spacing={1}
          onSubmit={(event) => {
            event.preventDefault();
            const input = event.currentTarget.elements.namedItem(
              "event",
            ) as HTMLInputElement | null;
            changeFilter("event", input?.value.trim() ?? "");
          }}
        >
          <TextField
            key={queryString}
            name="event"
            size="small"
            label="Event"
            placeholder="Any event"
            defaultValue={filters.event ?? ""}
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <Button type="submit">Apply</Button>
        </Stack>
        {filters.source || filters.status || filters.event ? (
          <Button
            onClick={() => {
              router.push(pathname);
            }}
          >
            Clear filters
          </Button>
        ) : null}
        <Button
          onClick={() => {
            setReloads((count) => count + 1);
          }}
        >
          Refresh
        </Button>
      </Stack>
      {!current ? (
        <Typography role="status" variant="body2" color="text.secondary">
          Loading deliveries…
        </Typography>
      ) : null}
      {current?.error ? (
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              onClick={() => {
                setReloads((count) => count + 1);
              }}
            >
              Retry
            </Button>
          }
        >
          Could not load deliveries. Try again.
        </Alert>
      ) : null}
      {current?.data ? (
        <>
          <RecordList
            title="Recent deliveries"
            count={current.data.items.length}
          >
            {current.data.items.length === 0 ? (
              <RecordListEmpty
                title="No deliveries"
                description={
                  filters.source || filters.status || filters.event
                    ? "No deliveries match these filters. Clear a filter to see more."
                    : "Inbound events for this project's connected integrations will appear here."
                }
              />
            ) : (
              current.data.items.map((delivery, index) => (
                <RecordListRow
                  key={delivery.id}
                  isFirst={index === 0}
                  primary={
                    <Stack
                      direction="row"
                      spacing={1}
                      alignItems="center"
                      flexWrap="wrap"
                      useFlexGap
                    >
                      <Typography
                        variant="body2"
                        sx={{ fontWeight: 600, overflowWrap: "anywhere" }}
                      >
                        {delivery.source} · {delivery.event}
                        {delivery.action ? ` · ${delivery.action}` : ""}
                      </Typography>
                      <Chip
                        size="small"
                        variant="outlined"
                        color={
                          delivery.status === "failed" ? "error" : "default"
                        }
                        label={delivery.status}
                      />
                    </Stack>
                  }
                  secondary={
                    <Typography variant="caption" color="text.secondary">
                      Received {formatDateTime(delivery.receivedAt)}
                      {delivery.processedAt
                        ? ` · processed ${formatDateTime(delivery.processedAt)}`
                        : ""}
                      {delivery.reason ? ` · ${delivery.reason}` : ""}
                    </Typography>
                  }
                  expanded={
                    <Stack spacing={0.75} sx={{ mt: 1 }}>
                      {delivery.dispatches.length === 0 ? (
                        <Typography variant="caption" color="text.secondary">
                          {delivery.status === "received"
                            ? "Awaiting processing; no dispatch outcomes recorded."
                            : "No dispatch outcomes recorded."}
                        </Typography>
                      ) : (
                        delivery.dispatches.map((dispatch, dispatchIndex) => (
                          <Stack
                            key={dispatchIndex}
                            direction="row"
                            spacing={1}
                            flexWrap="wrap"
                            useFlexGap
                            alignItems="center"
                          >
                            <Typography
                              variant="caption"
                              sx={{ overflowWrap: "anywhere" }}
                            >
                              {dispatch.ruleKey ?? "No rule key"} ·{" "}
                              {dispatch.outcome}
                              {dispatch.reason ? ` · ${dispatch.reason}` : ""}
                            </Typography>
                            {dispatch.taskId ? (
                              <Link
                                component={NextLink}
                                variant="caption"
                                href={taskRunPath(buildPath, {
                                  id: dispatch.taskId,
                                })}
                              >
                                Task →
                              </Link>
                            ) : null}
                            {dispatch.runId ? (
                              <Link
                                component={NextLink}
                                variant="caption"
                                href={buildPath("runs", dispatch.runId)}
                              >
                                Run →
                              </Link>
                            ) : null}
                          </Stack>
                        ))
                      )}
                    </Stack>
                  }
                />
              ))
            )}
          </RecordList>
          <Stack direction="row" spacing={2} alignItems="center">
            {filters.offset > 0 ? (
              <Link
                component={NextLink}
                href={pageHref(Math.max(0, filters.offset - 30))}
              >
                ← Newer
              </Link>
            ) : null}
            <Typography variant="caption" color="text.secondary">
              {current.data.items.length > 0
                ? `${String(filters.offset + 1)}–${String(filters.offset + current.data.items.length)}`
                : "No results"}
            </Typography>
            {current.data.nextOffset !== null ? (
              <Link
                component={NextLink}
                href={pageHref(current.data.nextOffset)}
              >
                Older →
              </Link>
            ) : null}
          </Stack>
        </>
      ) : null}
    </Stack>
  );
}
