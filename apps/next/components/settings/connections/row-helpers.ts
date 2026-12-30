import { z } from "zod";
import type { ConnectionsInput, RowFlag } from "./connection-types";

export const FLAG_LABELS: Record<RowFlag, string> = {
  needs_approval: "Needs approval",
  orphaned: "No longer in code",
  set_on_each_machine: "Set on each machine",
};

export const plural = (count: number, word: string) =>
  `${String(count)} ${word}${count === 1 ? "" : "s"}`;

const ruleEventsSchema = z.object({
  rules: z.array(z.object({ event: z.string() }).loose()),
});

/** Enabled automations with a rule on an event starting with `prefix`. */
export const automationsListening = (
  automations: ConnectionsInput["automations"],
  prefix: string,
): { key: string; title: string }[] =>
  automations
    .filter((automation) => {
      if (!automation.enabled) return false;
      const parsed = ruleEventsSchema.safeParse(
        automation.latestVersion?.document,
      );
      return (
        parsed.success &&
        parsed.data.rules.some((rule) => rule.event.startsWith(prefix))
      );
    })
    .map((automation) => ({
      key: automation.key,
      title: automation.title ?? automation.key,
    }));

export const startsAutomationLines = (
  automations: ConnectionsInput["automations"],
  prefix: string,
) =>
  automationsListening(automations, prefix).map(
    (automation) => `Starts automation: ${automation.title}`,
  );

export const integrationDetails = (
  integrations: ConnectionsInput["integrations"],
) =>
  integrations.flatMap((integration) => [
    ...(integration.status !== "active"
      ? [`${integration.id}: Import ${integration.status}`]
      : []),
    ...(integration.lastError ? [integration.lastError] : []),
  ]);
