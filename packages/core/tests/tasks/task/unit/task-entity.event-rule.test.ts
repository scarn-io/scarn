import { describe, expect, test } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";

const taskProps = () => ({
  projectId: createUuidV7(),
  workItemId: null,
  kind: "agent" as const,
  prompt: "Handle the event",
  status: "queued" as const,
  createdAt: new Date("2026-11-02T09:00:00.000Z"),
});

describe("event-rule owner identity", () => {
  test("an event rule alone owns a Task and survives entity copies", () => {
    const id = createUuidV7();
    const task = TaskEntity.create({ ...taskProps(), startedByEventRuleId: id });
    expect(task.startedByEventRuleId).toBe(id);
    expect(TaskEntity.rehydrate(task.toJSON()).startedByEventRuleId).toBe(id);
    expect(task.withGrants([], new Date()).startedByEventRuleId).toBe(id);
  });

  test("a Task still requires an owner and parses the event-rule UUID", () => {
    expect(() => TaskEntity.create(taskProps())).toThrow("A Task needs");
    expect(() => TaskEntity.create({
      ...taskProps(),
      startedByEventRuleId: "not-a-uuid" as UuidV7,
    })).toThrow();
  });

  test("a run parses the event-rule UUID and retains it when started", () => {
    const props = {
      projectId: createUuidV7(),
      workItemId: null,
      pipelineGraphId: createUuidV7(),
      pipelineGraphVersionId: createUuidV7(),
      status: "active" as const,
      inputJson: {},
      startedByEventRuleId: createUuidV7(),
    };
    const run = PipelineRunEntity.create(props);
    expect(run.withStarted(new Date()).startedByEventRuleId).toBe(props.startedByEventRuleId);
    expect(() => PipelineRunEntity.create({
      ...props,
      startedByEventRuleId: "not-a-uuid" as UuidV7,
    })).toThrow();
  });
});
