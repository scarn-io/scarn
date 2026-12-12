import { defineAutomation, onEvent } from "../../automations/define-automation";
import type { AutomationDefinition } from "../../automations/types";
import { contains } from "../../pipelines/conditions";
import type { PipelineDefinition } from "../../pipelines/define-pipeline";

/** A project automation, keyed `key`, that starts `pipeline` on every new work item labelled `label`. */
export function startOnLabel(
  key: string,
  label: string,
  pipeline: PipelineDefinition,
): AutomationDefinition {
  return defineAutomation({
    key,
    title: `Start on ${label}`,
    scope: "project",
    rules: [
      onEvent({
        key: `new-${label}`,
        event: "workItem.created",
        routes: [
          {
            when: (r) => contains(r.workItem.labels, label),
            to: (r) => pipeline.on(r.workItem),
          },
        ],
      }),
    ],
  });
}
