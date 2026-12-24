"use client";

/**
 * The project's Environments page: a read-only catalog of named environments
 * with their runtime, the steps assigned to them and how their runs went.
 * Environments are defined in code, so there are no write affordances. A row
 * links to `?environment=<name>`, which opens its details on the right.
 */

import {
  Alert,
  Box,
  Button,
  Link as MuiLink,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import DnsOutlinedIcon from "@mui/icons-material/DnsOutlined";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import type { EnvironmentOverviewContract } from "@scarn/core/pipeline-definitions/environment/contracts/environment-contracts";
import Link from "next/link";
import { RecordListEmpty } from "@/components/common/record-list/record-list-empty";
import { StatusChip } from "@/components/common/status-chip";
import { PageHeader } from "@/components/page-header";
import { EnvironmentDrawer } from "./environment-drawer";
import {
  ENVIRONMENT_QUERY_PARAM,
  formatRunningNow,
  formatStartDuration,
  formatStepCount,
  runtimeLabel,
} from "./environment-format";
import { CodeBlock, Mono } from "./parts";

export const ENVIRONMENTS_GUIDE_URL =
  "https://scarn-io.github.io/scarn/guides/environments/";

const DEFINE_ENVIRONMENT_SNIPPET = `// .scarn/pipeline-builder/environments.ts
import {
  defineEnvironment,
  Env,
  Runtime,
} from "@scarn/sdk/definitions/environments";

export const review = defineEnvironment({
  name: "review",
  description: "Shared review tools",
  runtime: Runtime.managed.bun1(),
  vars: {
    SERVICE_TOKEN: Env.inherit({ secret: true }),
  },
});`;

const DESCRIPTION =
  "What your steps run in: a runtime and variables. Environments are defined in code with defineEnvironment and pushed with your pipelines; a step names the environment it runs in.";

const MD_ONLY = { display: { xs: "none", md: "table-cell" } } as const;

function GuideButton() {
  return (
    <Button
      size="small"
      variant="outlined"
      href={ENVIRONMENTS_GUIDE_URL}
      target="_blank"
      rel="noopener noreferrer"
      startIcon={<MenuBookOutlinedIcon fontSize="small" />}
    >
      Environments guide
    </Button>
  );
}

function LiveCount({ count }: { count: number }) {
  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
      <Box
        aria-hidden
        sx={{
          width: 8,
          height: 8,
          flexShrink: 0,
          borderRadius: "50%",
          bgcolor: count > 0 ? "success.main" : "text.disabled",
        }}
      />
      <Typography
        variant="body2"
        color={count > 0 ? "text.primary" : "text.secondary"}
      >
        {formatRunningNow(count)}
      </Typography>
    </Stack>
  );
}

function EnvironmentRow({
  environment,
  href,
  selected,
}: {
  environment: EnvironmentOverviewContract;
  href: { pathname: string; query: Record<string, string> };
  selected: boolean;
}) {
  const runtime = runtimeLabel(environment.content.runtime);
  const { stats } = environment;

  return (
    <TableRow hover selected={selected} sx={{ verticalAlign: "top" }}>
      <TableCell sx={{ minWidth: 0, maxWidth: { xs: "none", md: 320 } }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <MuiLink
            component={Link}
            href={href}
            scroll={false}
            underline="hover"
            color="text.primary"
            aria-current={selected ? "true" : undefined}
            sx={{ fontWeight: 600, fontSize: 14 }}
          >
            {environment.name}
          </MuiLink>
          <Typography variant="caption" color="text.secondary">
            v{environment.latestVersion}
          </Typography>
          {environment.chatDefaults ? (
            <StatusChip value="info" label="Chat default" />
          ) : null}
        </Stack>
        {environment.description ? (
          <Typography variant="body2" color="text.secondary" noWrap>
            {environment.description}
          </Typography>
        ) : null}
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: { xs: "block", md: "none" }, mt: 0.5 }}
        >
          {runtime.detail} · {formatStepCount(environment.assignedTo.length)} ·{" "}
          {formatRunningNow(stats.runningNow)}
        </Typography>
      </TableCell>
      <TableCell sx={MD_ONLY}>
        <Typography variant="body2">{runtime.kind}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>
          {runtime.mono ? <Mono dim>{runtime.detail}</Mono> : runtime.detail}
        </Typography>
      </TableCell>
      <TableCell sx={MD_ONLY}>
        <Typography variant="body2" color="text.secondary">
          {formatStepCount(environment.assignedTo.length)}
        </Typography>
      </TableCell>
      <TableCell sx={MD_ONLY}>
        <LiveCount count={stats.runningNow} />
      </TableCell>
      <TableCell sx={MD_ONLY} align="right">
        <Typography variant="body2" color="text.secondary">
          {stats.runs7d}
        </Typography>
      </TableCell>
      <TableCell sx={MD_ONLY} align="right">
        <Typography variant="body2" color="text.secondary">
          {formatStartDuration(stats.p50StartMs)}
        </Typography>
      </TableCell>
    </TableRow>
  );
}

function EnvironmentsEmpty() {
  return (
    <Box sx={{ border: 1, borderColor: "divider", borderRadius: 2 }}>
      <RecordListEmpty
        icon={<DnsOutlinedIcon fontSize="medium" />}
        title="No environments yet"
        description="Define one with defineEnvironment next to your steps, then run scarn pipelines push. Steps name the environment they run in."
        action={
          <Stack spacing={2} sx={{ alignItems: "center", width: "100%" }}>
            <Box sx={{ width: { xs: "100%", sm: 520 }, maxWidth: "100%" }}>
              <CodeBlock code={DEFINE_ENVIRONMENT_SNIPPET} />
            </Box>
            <GuideButton />
          </Stack>
        }
      />
    </Box>
  );
}

export function EnvironmentsPage({
  environments,
  basePath,
  pipelinesPath,
  selectedName = null,
  loadFailed = false,
}: {
  environments: readonly EnvironmentOverviewContract[];
  /** The page's own path, which row links add `?environment=` to. */
  basePath: string;
  /** The project's Pipelines page, which the drawer's assigned steps link into. */
  pipelinesPath: string;
  /** The environment named in `?environment=`, if any. */
  selectedName?: string | null;
  loadFailed?: boolean;
}) {
  const running = environments.reduce((n, e) => n + e.stats.runningNow, 0);
  const selected =
    environments.find((environment) => environment.name === selectedName) ??
    null;

  return (
    <Box>
      <PageHeader
        title="Environments"
        description={DESCRIPTION}
        actions={environments.length > 0 ? <GuideButton /> : undefined}
      />
      {loadFailed ? (
        <Alert severity="error">Couldn&apos;t load environments.</Alert>
      ) : environments.length === 0 ? (
        <EnvironmentsEmpty />
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {environments.length === 1
              ? "1 environment"
              : `${String(environments.length)} environments`}{" "}
            · {running} running now
          </Typography>
          <Box
            sx={{
              border: 1,
              borderColor: "divider",
              borderRadius: 2,
              overflowX: "auto",
              bgcolor: "background.paper",
            }}
          >
            <Table size="small" aria-label="Environments">
              <TableHead>
                <TableRow sx={{ "& th": { color: "text.secondary" } }}>
                  <TableCell>Name</TableCell>
                  <TableCell sx={MD_ONLY}>Runtime</TableCell>
                  <TableCell sx={MD_ONLY}>Assigned steps</TableCell>
                  <TableCell sx={MD_ONLY}>Running now</TableCell>
                  <TableCell sx={MD_ONLY} align="right">
                    Runs (7d)
                  </TableCell>
                  <TableCell sx={MD_ONLY} align="right">
                    p50 start
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {environments.map((environment) => (
                  <EnvironmentRow
                    key={environment.name}
                    environment={environment}
                    href={{
                      pathname: basePath,
                      query: { [ENVIRONMENT_QUERY_PARAM]: environment.name },
                    }}
                    selected={environment.name === selectedName}
                  />
                ))}
              </TableBody>
            </Table>
          </Box>
        </>
      )}
      <EnvironmentDrawer
        environment={selected}
        basePath={basePath}
        pipelinesPath={pipelinesPath}
      />
    </Box>
  );
}
