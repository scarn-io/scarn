/**
 * Compiles a rule's `schedule` options (cron, timezone, concurrency),
 * checking them as publishing does.
 */
import {
  cronExpressionError,
  DEFAULT_INTEGRATION_CONCURRENCY,
  isIntegrationEvent,
  MAX_RULE_CONCURRENCY_GROUPS,
  scheduleConcurrencySchema,
  timezoneError,
  type AutomationEvent,
  type ScheduleConcurrency,
} from "../contracts/automation-document";
import {
  isConcurrencyGroupHandle,
  type ConcurrencyGroupHandle,
} from "../definitions/concurrency-groups/define-concurrency-group";
import {
  issue,
  type CompileState,
  type Segment,
} from "../pipelines/compile-state";
import type { SourceSite } from "../pipelines/source";
import { compileEventKey } from "./conversation";
import type { ScheduleConcurrencySetting, ScheduleOptions } from "./types";

/** The schedule options in `onEvent`'s options, if any were given. */
export function scheduleOptionsOf(
  options: object,
): ScheduleOptions | undefined {
  const { cron, timezone, concurrency } = options as Partial<ScheduleOptions>;
  if (
    cron === undefined &&
    timezone === undefined &&
    concurrency === undefined
  ) {
    return undefined;
  }
  return { cron: cron as string, timezone, concurrency };
}

/** The document fields for a rule's schedule options; reports bad ones. */
export function compileSchedule(
  state: CompileState,
  {
    event,
    schedule,
    site,
  }: {
    event: AutomationEvent;
    schedule: ScheduleOptions | undefined;
    site: SourceSite | null;
  },
  context: object,
  base: readonly Segment[],
): Record<string, unknown> {
  const report = (field: string, message: string): void => {
    issue(state, site, [...base, field], message);
  };
  if (isIntegrationEvent(event)) {
    if (schedule?.cron !== undefined || schedule?.timezone !== undefined) {
      report("cron", "integration rules take no cron or timezone");
    }
    return {
      concurrency: { ...DEFAULT_INTEGRATION_CONCURRENCY },
      ...(schedule?.concurrency === undefined
        ? {}
        : compileRuleConcurrency(
            schedule.concurrency,
            (message) => {
              report("concurrency", message);
            },
            "integration",
            (spec) =>
              compileEventKey("concurrency.key", state, spec, context, site, [
                ...base,
                "concurrency",
                "key",
              ]),
          )),
    };
  }
  if (event !== "schedule") {
    if (schedule !== undefined) {
      report(
        "cron",
        `only a "schedule" rule takes cron, timezone and concurrency; "${event}" rules start when the event happens`,
      );
    }
    return {};
  }
  if (typeof schedule?.cron !== "string") {
    report("cron", 'a "schedule" rule needs a cron expression');
    return {};
  }
  const out: Record<string, unknown> = { cron: schedule.cron };
  const cronError = cronExpressionError(schedule.cron);
  if (cronError !== null) {
    report("cron", cronError);
  }
  if (schedule.timezone !== undefined) {
    const error =
      typeof schedule.timezone === "string"
        ? timezoneError(schedule.timezone)
        : "timezone must be an IANA timezone name";
    if (error !== null) {
      report("timezone", error);
    }
    out["timezone"] = schedule.timezone;
  }
  if (schedule.concurrency !== undefined) {
    Object.assign(
      out,
      compileRuleConcurrency(schedule.concurrency, (message) => {
        report("concurrency", message);
      }),
    );
  }
  return out;
}

const entriesOf = (
  setting: ScheduleConcurrencySetting,
): readonly (ScheduleConcurrency | ConcurrencyGroupHandle)[] =>
  Array.isArray(setting)
    ? (setting as readonly (ScheduleConcurrency | ConcurrencyGroupHandle)[])
    : [setting as ScheduleConcurrency | ConcurrencyGroupHandle];

/**
 * Splits a schedule's `concurrency` into its own limit (`concurrency`) and
 * named group keys (`concurrencyGroups`): at most one of each, and the
 * inline limit takes no `per` (a schedule's own group is per project). Only
 * an integration rule's inline limit takes a `key`, compiled by `compileConcurrencyKey`.
 */
function compileRuleConcurrency(
  setting: ScheduleConcurrencySetting,
  report: (message: string) => void,
  kind = "schedule",
  // eslint-disable-next-line local/no-unknown-parameter-type -- author key specs are validated by the compiler
  compileConcurrencyKey?: (spec: unknown) => object | string | undefined,
): Record<string, unknown> {
  const limits: unknown[] = [];
  const handles: ConcurrencyGroupHandle[] = [];
  for (const entry of entriesOf(setting)) {
    if (isConcurrencyGroupHandle(entry)) {
      handles.push(entry);
    } else {
      limits.push(entry);
    }
  }
  if (limits.length > 1) {
    report("concurrency may have at most one inline limit");
  }
  if (handles.length > MAX_RULE_CONCURRENCY_GROUPS) {
    report(
      `a ${kind} rule can join at most ${String(MAX_RULE_CONCURRENCY_GROUPS)} named concurrency group`,
    );
  }
  const [entry] = limits;
  const out: Record<string, unknown> = {};
  if (entry !== undefined) {
    const isObject = typeof entry === "object" && entry !== null;
    const { key: keySpec, ...rest } = isObject
      ? (entry as Record<string, unknown>)
      : {};
    const limit = isObject ? rest : entry;
    if (
      typeof limit === "object" &&
      limit !== null &&
      "per" in limit &&
      limit.per !== undefined
    ) {
      report(
        `a ${kind}'s own concurrency is always per project, so it takes no "per"; use a defineConcurrencyGroup handle to share a limit`,
      );
    } else if (!scheduleConcurrencySchema.safeParse(limit).success) {
      report(
        "concurrency needs max, an integer of at least 1, and waiting, a non-negative integer",
      );
    }
    if (keySpec === undefined) {
      out["concurrency"] = limit;
    } else if (compileConcurrencyKey === undefined) {
      report(
        `a ${kind}'s concurrency takes no "key"; only integration rules limit runs per key`,
      );
      out["concurrency"] = limit;
    } else {
      const key = compileConcurrencyKey(keySpec);
      out["concurrency"] = key === undefined ? limit : { ...limit, key };
    }
  }
  if (handles.length > 0) {
    out["concurrencyGroups"] = handles.map((handle) => handle.key);
  }
  return out;
}

/** The `defineConcurrencyGroup` handles a rule's schedule options name. */
export function scheduleConcurrencyHandles(
  schedule: ScheduleOptions | undefined,
): ConcurrencyGroupHandle[] {
  if (schedule?.concurrency === undefined) return [];
  return entriesOf(schedule.concurrency).filter(isConcurrencyGroupHandle);
}
