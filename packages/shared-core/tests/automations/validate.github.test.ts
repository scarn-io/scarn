import { describe, expect, test } from "bun:test";
import { validateAutomation } from "../../src/automations";
import { expectError } from "../pipelines/helpers";
import { catalog, project } from "./validate-fixtures";

const github = (overrides: object = {}) =>
  project([
    {
      key: "review",
      event: "integrations.github.issues",
      next: {
        routes: [
          {
            kind: "step",
            to: "research",
            args: { question: "event.payload.issue.title" },
            when: {
              path: "event.payload.issue.user.login",
              op: "equal",
              value: "dana",
            },
          },
        ],
      },
      ...overrides,
    },
  ]);

describe("GitHub integration validation", () => {
  test.concurrent(
    "round trips nested payload refs and conversation concat",
    () => {
      const result = validateAutomation(
        github({
          conversation: {
            key: {
              concat: [
                { value: "github:" },
                "event.github.repo.fullName",
                { value: ":" },
                "event.payload.issue.node_id",
              ],
            },
          },
        }),
        catalog,
      );
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("expected valid document");
      expect(result.document.rules[0]).toMatchObject({
        event: "integrations.github.issues",
        concurrency: { max: 3, waiting: 20 },
      });
      expect(validateAutomation(result.document, catalog)).toEqual(result);
    },
  );

  test.concurrent(
    "accepts nullable envelope refs and literal conversation keys",
    () => {
      for (const key of [
        "event.github.action",
        { value: "one-conversation" },
      ]) {
        expect(
          validateAutomation(github({ conversation: { key } }), catalog).errors,
        ).toEqual([]);
      }
    },
  );

  test.concurrent("types envelope refs and checks every concat part", () => {
    const result = validateAutomation(
      github({
        conversation: {
          key: {
            concat: [
              "event.github.repo.id",
              "event.github.repo.fullNmae",
              "event.workItem.id",
            ],
          },
        },
      }),
      catalog,
    );
    expectError(result.errors, {
      path: "/rules/0/conversation/key/concat/0",
      code: "type_mismatch",
    });
    expectError(result.errors, {
      path: "/rules/0/conversation/key/concat/1",
      code: "unknown_path",
    });
    expectError(result.errors, {
      path: "/rules/0/conversation/key/concat/2",
      code: "reference_not_allowed",
    });
  });

  test.concurrent("rejects non-event key refs", () => {
    const result = validateAutomation(
      github({ conversation: { key: "input.key" } }),
      catalog,
    );
    expectError(result.errors, {
      path: "/rules/0/conversation/key",
      code: "invalid_reference",
    });
  });

  test.concurrent("rejects work-item, schedule and Slack refs", () => {
    for (const ref of [
      "event.workItem.title",
      "event.child.id",
      "event.schedule.key",
      "event.mention.text",
    ]) {
      const result = validateAutomation(
        github({ conversation: { key: ref } }),
        catalog,
      );
      expectError(result.errors, {
        path: "/rules/0/conversation/key",
        code: "reference_not_allowed",
      });
    }
  });

  test.concurrent("GitHub roots are unavailable on work-item events", () => {
    for (const ref of [
      "event.github.deliveryId",
      "event.payload.issue.title",
    ]) {
      const result = validateAutomation(
        github({
          event: "workItem.created",
          next: {
            routes: [
              {
                kind: "step",
                to: "research",
                on: "workItem",
                args: { question: ref },
              },
            ],
          },
        }),
        catalog,
      );
      expectError(result.errors, {
        path: "/rules/0/next/routes/0/args/question",
        code: "reference_not_allowed",
      });
    }
  });

  test.concurrent(
    "rejects attach and work-item target subjects on integration events",
    () => {
      for (const target of [
        { kind: "attach", automation: "wayfinder" },
        { kind: "pipeline", to: "research", on: "workItem" },
        { kind: "step", to: "plan", on: "child" },
      ]) {
        const result = validateAutomation(
          github({ next: { routes: [target] } }),
          catalog,
        );
        expect(result.ok).toBe(false);
        expect(result.errors.some((error) => error.code === "schema")).toBe(
          true,
        );
      }
    },
  );
});
