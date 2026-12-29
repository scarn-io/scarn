import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  isProjectRunInProgress,
  PROJECT_RUN_STATUS_TABS,
  projectRunBucketValues,
  projectRunStatusValues,
  projectRunTypeValues,
  type ProjectRunsCountsContract,
  type ProjectRunStatus,
  type ProjectRunType,
  type ProjectRunWhatRan,
} from "../contracts/project-runs-contracts";
import type {
  ProjectRunCountGroup,
  ProjectRunsCountFilter,
  ProjectRunsValueFilter,
} from "./project-runs-reader";

type FacetCount = { inProgress: number; needsYou: boolean; count: number };

const emptyFacet = (): FacetCount => ({
  inProgress: 0,
  needsYou: false,
  count: 0,
});

/** The filters the counts tell apart; a facet ignores its own. */
type Dimension = "status" | "whatRan" | "by" | "kind" | "outcome";

type Matches = Record<Dimension, boolean>;

const matchesValues = <T>(
  filter: ProjectRunsValueFilter<T> | undefined,
  matches: (value: T) => boolean,
): boolean =>
  (filter?.in === undefined || filter.in.some(matches)) &&
  !(filter?.notIn ?? []).some(matches) &&
  (filter?.and === undefined || matchesValues(filter.and, matches));

const matchesOf = (
  group: ProjectRunCountGroup,
  filter: ProjectRunsCountFilter,
): Matches => ({
  status:
    (filter.statuses === undefined || filter.statuses.includes(group.status)) &&
    !(filter.notStatuses ?? []).includes(group.status),
  whatRan:
    matchesValues(filter.whatRan, (value) => group.whatRanFilter === value) &&
    (filter.atNode === undefined || group.atNode),
  by:
    matchesValues(filter.startedBy, (value) =>
      typeof value === "object"
        ? group.startedByUserId === value.userId
        : value === "me"
          ? group.startedByActor
          : value === "scheduled"
            ? group.scheduled
            : group.startedByAutomation?.id === value,
    ) &&
    matchesValues(
      filter.startedByUserIds,
      (value) => group.startedByUserId === value,
    ),
  kind: matchesValues(filter.kinds, (value) => group.type === value),
  outcome: matchesValues(filter.outcomes, (value) => group.outcome === value),
});

const DIMENSIONS: readonly Dimension[] = [
  "status",
  "whatRan",
  "by",
  "kind",
  "outcome",
];

const allBut = (matches: Matches, ...ignored: Dimension[]): boolean =>
  DIMENSIONS.every(
    (dimension) => ignored.includes(dimension) || matches[dimension],
  );

const addLive = (facet: FacetCount, group: ProjectRunCountGroup): void => {
  if (isProjectRunInProgress(group.status)) {
    facet.inProgress += group.count;
  }
  if (group.status === "needs-you" && group.count > 0) {
    facet.needsYou = true;
  }
};

/**
 * Adds a group to a facet value: `count` when it matches every filter but
 * the facet's own; `inProgress` and `needsYou` ignore the status filter too.
 */
const addTo = (
  facet: FacetCount,
  group: ProjectRunCountGroup,
  matches: Matches,
  own: Dimension,
): void => {
  if (allBut(matches, own)) {
    facet.count += group.count;
  }
  if (allBut(matches, own, "status")) {
    addLive(facet, group);
  }
};

/**
 * A facet's values by key. A value shows once a group of it matches every
 * filter but the facet's own and the status filter.
 */
class FacetValues<T extends object> {
  readonly values = new Map<string, FacetCount & T>();

  constructor(private readonly own: Dimension) {}

  add(
    key: string,
    describe: () => T,
    group: ProjectRunCountGroup,
    matches: Matches,
  ): void {
    if (!allBut(matches, this.own, "status")) {
      return;
    }
    const entry = this.values.get(key) ?? { ...emptyFacet(), ...describe() };
    addTo(entry, group, matches, this.own);
    this.values.set(key, entry);
  }

  sorted(
    compare: (left: FacetCount & T, right: FacetCount & T) => number,
  ): (FacetCount & T)[] {
    return [...this.values.values()].sort(compare);
  }
}

const byLabel = (left: { label: string }, right: { label: string }) =>
  left.label.localeCompare(right.label);

const whatRanOf = (group: ProjectRunCountGroup): ProjectRunWhatRan => {
  switch (group.type) {
    case "pipeline":
      return {
        kind: "pipeline",
        id: parseUuidV7(group.whatRanFilter),
        name: group.whatRanName,
      };
    case "step":
      return {
        kind: "step",
        id: parseUuidV7(group.whatRanFilter),
        name: group.whatRanName,
      };
    case "task":
      return { kind: "task", name: group.whatRanName };
  }
};

const WHAT_RAN_ORDER: Record<ProjectRunWhatRan["kind"], number> = {
  pipeline: 0,
  step: 1,
  task: 2,
};

const zeroes = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

type Counts = ProjectRunsCountsContract;

/**
 * Rolls the reader's count groups up into the Runs list's counts. Buckets and
 * statuses count every filter but the status one; each facet's values count
 * every filter but the facet's own (so picking an automation still shows
 * the others), and `overall` ignores them all. `includeViewer` adds the
 * `You` entry, for members. Every kind is listed, even with no runs.
 */
export const projectRunsCounts = (
  groups: readonly ProjectRunCountGroup[],
  filter: ProjectRunsCountFilter,
  includeViewer: boolean,
): Counts => {
  const buckets = zeroes(projectRunBucketValues);
  const statuses = zeroes<ProjectRunStatus>(projectRunStatusValues);
  let total = 0;
  const overall = emptyFacet();
  const you = emptyFacet();
  const scheduled = emptyFacet();
  let anyScheduled = false;
  const automations = new FacetValues<{ filter: UuidV7; label: string }>("by");
  const users = new FacetValues<{ userId: UuidV7; label: string }>("by");
  const whatRan = new FacetValues<
    Pick<Counts["whatRan"][number], "filter" | "whatRan">
  >("whatRan");
  const kinds = new FacetValues<{ label: ProjectRunType }>("kind");
  const outcomes = new FacetValues<{ label: string }>("outcome");
  for (const group of groups) {
    const matches = matchesOf(group, filter);
    addLive(overall, group);
    if (allBut(matches, "status")) {
      statuses[group.status] += group.count;
      for (const bucket of projectRunBucketValues) {
        if (
          (PROJECT_RUN_STATUS_TABS[bucket] as readonly string[]).includes(
            group.status,
          )
        ) {
          buckets[bucket] += group.count;
        }
      }
      if (matches.status) {
        total += group.count;
      }
    }
    if (allBut(matches, "by", "status")) {
      if (group.startedByActor) {
        addTo(you, group, matches, "by");
      }
      if (group.scheduled) {
        anyScheduled = true;
        addTo(scheduled, group, matches, "by");
      }
    }
    const automation = group.startedByAutomation;
    if (automation) {
      automations.add(
        automation.id,
        () => ({
          filter: automation.id,
          label: automation.title ?? automation.key,
        }),
        group,
        matches,
      );
    }
    const userId = group.startedByUserId;
    if (userId) {
      users.add(
        userId,
        () => ({ userId, label: group.startedByUsername ?? userId }),
        group,
        matches,
      );
    }
    whatRan.add(
      group.whatRanFilter,
      () => ({ filter: group.whatRanFilter, whatRan: whatRanOf(group) }),
      group,
      matches,
    );
    kinds.add(group.type, () => ({ label: group.type }), group, matches);
    const outcome = group.outcome;
    if (outcome !== null) {
      outcomes.add(outcome, () => ({ label: outcome }), group, matches);
    }
  }
  return {
    buckets,
    statuses,
    total,
    overall: { inProgress: overall.inProgress, needsYou: overall.needsYou },
    startedBy: [
      ...(includeViewer
        ? [{ ...you, filter: "me" as const, label: "You" }]
        : []),
      ...(anyScheduled || filter.startedBy?.in?.includes("scheduled")
        ? [{ ...scheduled, filter: "scheduled" as const, label: "Scheduled" }]
        : []),
      ...automations.sorted(byLabel),
    ],
    startedByUsers: users.sorted(byLabel),
    whatRan: whatRan.sorted(
      (left, right) =>
        WHAT_RAN_ORDER[left.whatRan.kind] -
          WHAT_RAN_ORDER[right.whatRan.kind] ||
        left.whatRan.name.localeCompare(right.whatRan.name),
    ),
    kinds: projectRunTypeValues.map(
      (label) => kinds.values.get(label) ?? { ...emptyFacet(), label },
    ),
    outcomes: outcomes.sorted(byLabel),
  };
};
