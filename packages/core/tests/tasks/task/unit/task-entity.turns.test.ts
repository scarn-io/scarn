import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { CoreValidationError } from "@/lib/errors";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import {
  promptTaskSpec,
  stepDefinitionTaskSpec,
} from "@/tasks/task/application/start-task-from-step-definition";
import { taskMaxTurns } from "@/tasks/task/domain/task-turns";

const stepDefinition = (maxTurns?: number | null, grantRequests?: boolean) =>
  StepDefinitionEntity.create({
    projectId: createUuidV7(),
    key: "chat",
    name: "Chat",
    description: null,
    prompt: "Talk it through.",
    version: 1,
    kind: "user_defined",
    inputSchemaJson: { type: "object" },
    resultSchemaJson: null,
    maxTurns,
    grantRequests,
    taskExecutionConfigId: null,
    status: "active",
  });

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(CoreValidationError);
    return (error as CoreValidationError).code;
  }
  return undefined;
};

describe("standalone Task turns", () => {
  test.concurrent("a standalone Task copies its step's maxTurns", () => {
    expect(stepDefinitionTaskSpec(stepDefinition(3), false).maxTurns).toBe(3);
  });

  test.concurrent.each([[undefined], [null]])(
    "a step with maxTurns %p gives its Tasks default mode (null)",
    (maxTurns) => {
      expect(
        stepDefinitionTaskSpec(stepDefinition(maxTurns), false).maxTurns,
      ).toBeNull();
    },
  );

  test.concurrent("a prompt Task is in default mode", () => {
    expect(promptTaskSpec("Explain checkout.").maxTurns).toBeNull();
  });

  test.concurrent.each([[0], [-1], [1.5]])(
    "a step definition refuses maxTurns %p",
    (maxTurns) => {
      expect(codeOf(() => stepDefinition(maxTurns))).toBe(
        "STEP_DEFINITION_MAX_TURNS_INVALID",
      );
    },
  );

  test.concurrent("a step with grantRequests needs turns", () => {
    expect(codeOf(() => stepDefinition(null, true))).toBe(
      "STEP_GRANT_REQUESTS_NEED_TURNS",
    );
    expect(codeOf(() => stepDefinition(4, true))).toBeUndefined();
  });
});

describe("taskMaxTurns", () => {
  test.concurrent("a node overrides the max of a step with turns", () => {
    expect(taskMaxTurns(5, 2)).toBe(2);
    expect(taskMaxTurns(5)).toBe(5);
  });

  test.concurrent("a step without turns stays in default mode", () => {
    expect(taskMaxTurns(null)).toBeNull();
    expect(taskMaxTurns(null, 3)).toBeNull();
  });
});
