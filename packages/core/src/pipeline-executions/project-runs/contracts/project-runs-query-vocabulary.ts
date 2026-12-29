import type { ProjectRunsCountsContract } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import type {
  RunsQueryOption,
  RunsQueryVocabulary,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-keys";

const optionOf = (value: string, count: number): RunsQueryOption => ({
  value,
  hint: `${String(count)} ${count === 1 ? "run" : "runs"}`,
});

/**
 * The suggestion vocabulary a Runs page's counts give: pipeline and step
 * names, people, automations and outcomes, each hinted with its count.
 */
export const runsQueryVocabularyOf = (
  counts: ProjectRunsCountsContract,
): RunsQueryVocabulary => ({
  pipelines: counts.whatRan.flatMap((entry) =>
    entry.whatRan.kind === "pipeline"
      ? [optionOf(entry.whatRan.name, entry.count)]
      : [],
  ),
  steps: counts.whatRan.flatMap((entry) =>
    entry.whatRan.kind === "step"
      ? [optionOf(entry.whatRan.name, entry.count)]
      : [],
  ),
  people: counts.startedByUsers.map((entry) =>
    optionOf(entry.label, entry.count),
  ),
  automations: counts.startedBy.flatMap((entry) =>
    entry.filter === "me" || entry.filter === "scheduled"
      ? []
      : [optionOf(entry.label, entry.count)],
  ),
  outcomes: counts.outcomes.map((entry) => optionOf(entry.label, entry.count)),
});
