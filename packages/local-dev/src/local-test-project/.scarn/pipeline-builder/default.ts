import { contains, equal } from "@scarn/sdk/pipelines";
import { defineAutomation, onEvent, skip } from "@scarn/sdk/automations";
import ldBundles from "./ld-bundles";
import ldChoice from "./ld-choice";
import ldDecision from "./ld-decision";
import ldErrors from "./ld-errors";
import ldGrill from "./ld-grill";
import ldLanesMerge from "./ld-lanes-merge";
import ldLinear from "./ld-linear";
import ldLoop from "./ld-loop";
import ldCodestepWithMcp from "./ld-codestep-with-mcp";
import ldConcurrency from "./ld-concurrency";
import ldMerges from "./ld-merges";
import ldReply from "./ld-reply";
import ldRoutesAll from "./ld-routes-all";
import ldSecrets from "./ld-secrets";

/**
 * Closed items are never ready, so they never reach this rule. Resolved items
 * and the issues `ld-github-import` imports (labelled `github`) are skipped;
 * `fields.demo` (a pipeline key without `ld-`) picks the
 * pipeline; anything else runs `ld-linear`, including the items the
 * `ld-schedule` automation creates (`demo: "schedule"`). Each route binds
 * the pipeline's input from the work item's title, description and the
 * fields that steer it.
 */
export default defineAutomation({
  key: "default",
  title: "Local dev default",
  scope: "project",
  rules: [
    onEvent({
      key: "route-ready",
      event: "workItem.ready",
      routes: [
        {
          when: (r) => equal(r.workItem.fields.status, "resolved"),
          to: skip,
        },
        {
          when: (r) => contains(r.workItem.labels, "github"),
          to: skip,
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "choice"),
          to: (r) =>
            ldChoice({
              title: r.workItem.title,
              description: r.workItem.description,
              severity: r.workItem.fields.severity,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "decision"),
          to: (r) =>
            ldDecision({
              title: r.workItem.title,
              description: r.workItem.description,
              requiresApproval: r.workItem.fields.requiresApproval,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "reply"),
          to: (r) =>
            ldReply({
              title: r.workItem.title,
              description: r.workItem.description,
              detail: r.workItem.fields.detail,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "loop"),
          to: (r) =>
            ldLoop({ passOnAttempt: r.workItem.fields.passOnAttempt }).on(
              r.workItem,
            ),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "errors"),
          to: (r) =>
            ldErrors({ failMode: r.workItem.fields.failMode }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "lanes-merge"),
          to: (r) =>
            ldLanesMerge({
              title: r.workItem.title,
              description: r.workItem.description,
              files: r.workItem.fields.files,
              failFiles: r.workItem.fields.failFiles,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "routes-all"),
          to: (r) =>
            ldRoutesAll({
              title: r.workItem.title,
              description: r.workItem.description,
              category: r.workItem.fields.category,
              affectedPages: r.workItem.fields.affectedPages,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "merges"),
          to: (r) =>
            ldMerges({
              title: r.workItem.title,
              services: r.workItem.fields.services,
              unhealthy: r.workItem.fields.unhealthy,
              failingSuite: r.workItem.fields.failingSuite,
              scan: r.workItem.fields.scan,
              advisories: r.workItem.fields.advisories,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "grill"),
          to: (r) => ldGrill({ topic: r.workItem.title }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "secrets"),
          to: (r) => ldSecrets.on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "codestep-with-mcp"),
          to: (r) =>
            ldCodestepWithMcp({
              sku: r.workItem.fields.sku,
              quantity: r.workItem.fields.quantity,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "bundles"),
          to: (r) =>
            ldBundles({
              title: r.workItem.title,
              description: r.workItem.description,
            }).on(r.workItem),
        },
        {
          when: (r) => equal(r.workItem.fields.demo, "concurrency"),
          to: (r) =>
            ldConcurrency({
              title: r.workItem.title,
              holdSeconds: r.workItem.fields.holdSeconds,
            }).on(r.workItem),
        },
      ],
      otherwise: (r) =>
        ldLinear({
          title: r.workItem.title,
          description: r.workItem.description,
        }).on(r.workItem),
    }),
  ],
});
