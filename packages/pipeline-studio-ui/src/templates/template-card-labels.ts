/** The text on a library entry's gallery card, kept free of React so it's unit tested. */
import type { PipelineTemplateCard, TemplateParameter } from "./templates-api";

function plural(
  count: number,
  singular: string,
  pluralForm = `${singular}s`,
): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

/** "N step(s)": every step the written module exports. */
export function formatStepCount(
  card: Pick<PipelineTemplateCard, "stepCount">,
): string {
  return plural(card.stepCount, "step");
}

/** "Pipeline" or "Automation": what the written module defines. */
export function formatEntryKind(
  card: Pick<PipelineTemplateCard, "entry">,
): string {
  return card.entry.kind === "automation" ? "Automation" : "Pipeline";
}

/** "No setup" with no required parameters, else "N required setting(s)". */
export function formatSetupLabel(
  parameters: readonly Pick<TemplateParameter, "required">[],
): string {
  const required = parameters.filter((param) => param.required).length;
  return required === 0 ? "No setup" : plural(required, "required setting");
}

/** "Optional: a, b" naming the optional parameters by label, or null when there are none. */
export function formatOptionalSettings(
  parameters: readonly Pick<TemplateParameter, "required" | "label">[],
): string | null {
  const optional = parameters.filter((param) => !param.required);
  return optional.length === 0
    ? null
    : `Optional: ${optional.map((param) => param.label).join(", ")}`;
}

/** True when the entry's default base key or one of its step keys is taken. */
export function hasKeyConflicts(
  card: Pick<PipelineTemplateCard, "conflicts">,
): boolean {
  return (
    card.conflicts.baseKeyTaken || card.conflicts.takenStepKeys.length > 0
  );
}
