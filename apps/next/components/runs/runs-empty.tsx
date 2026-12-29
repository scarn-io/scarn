import { Box, Typography } from "@mui/material";
import { colors } from "@scarn/design-tokens";
import { tokenizeRunsQuery } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";
import { valuesOf } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import type { RunsCounts } from "./runs-api";

const HINT = "Try adjusting your search filters, or pick a saved view.";

/** Qualifiers that only pick a status or an order, never narrow the project. */
const STATUS_ONLY_KEYS = new Set(["is", "status", "sort"]);

/**
 * Whether the project has no runs at all. The status counts apply every
 * filter except the status ones, so with nothing else in the query they
 * add up to every run in the project.
 */
export function projectHasNoRuns(
  query: string,
  counts: RunsCounts | null,
): boolean {
  if (counts === null) return false;
  const statusOnly = tokenizeRunsQuery(query).every(
    (token) => token.key !== null && STATUS_ONLY_KEYS.has(token.key),
  );
  const all = Object.values(counts.statuses).reduce((sum, n) => sum + n, 0);
  return statusOnly && all === 0;
}

/** The copy for an empty Runs list: what matched nothing, and what to try. */
export function runsEmptyCopy(
  query: string,
  counts: RunsCounts | null = null,
): {
  title: string;
  hint: string;
} {
  if (projectHasNoRuns(query, counts)) {
    return {
      title: "No runs yet",
      hint: "Start a task or run a pipeline, and it shows up here.",
    };
  }
  const text = tokenizeRunsQuery(query)
    .filter((token) => token.key === null && !token.negated)
    .map((token) => token.raw)
    .join(" ");
  if (text.length > 0) {
    return {
      title: `No runs match “${text}”.`,
      hint: "Search looks at titles, work item keys, pipelines, status lines and node ids.",
    };
  }
  const buckets = valuesOf(query, "is");
  if (buckets.length === 1 && buckets[0] === "needs-you") {
    return { title: "Nothing here is waiting on you.", hint: HINT };
  }
  return { title: "No results", hint: HINT };
}

export function RunsEmpty({
  query,
  counts,
}: {
  query: string;
  counts: RunsCounts | null;
}) {
  const { title, hint } = runsEmptyCopy(query, counts);
  return (
    <Box data-testid="runs-empty" sx={{ py: 10, px: 2, textAlign: "center" }}>
      <Typography sx={{ fontSize: 24, fontWeight: 600 }}>{title}</Typography>
      <Typography sx={{ fontSize: 14, color: colors.textMuted, mt: 1 }}>
        {hint}
      </Typography>
    </Box>
  );
}
