import { describe, expect, test } from "bun:test";
import { getStepRunStatusLabel } from "./step-run-status-icon";

describe("getStepRunStatusLabel", () => {
  test("labels a node with no visit as not run", () => {
    expect(getStepRunStatusLabel(null)).toBe("Not run");
  });

  test("labels the derived liveness statuses distinctly", () => {
    expect(getStepRunStatusLabel("abandoned")).not.toBe(
      getStepRunStatusLabel("timeout"),
    );
    expect(getStepRunStatusLabel("queued")).not.toBe(
      getStepRunStatusLabel("running"),
    );
  });
});
