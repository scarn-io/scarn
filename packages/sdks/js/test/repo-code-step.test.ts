import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { Repo, defineCodeStep } from "../src";

describe("defineCodeStep — repo", () => {
  const base = { key: "c", name: "C" } as const;

  test("omitted repo emits no repo field", () => {
    const spec = defineCodeStep({ ...base, fn: () => ({}) });
    expect("repo" in spec).toBe(false);
  });

  test("static and function forms compile, with result typed from resultSchema", () => {
    const readOnly = defineCodeStep({
      ...base,
      fn: () => ({}),
      repo: Repo.readOnly(),
    });
    const readWrite = defineCodeStep({
      ...base,
      inputSchema: z.object({ ticket: z.string() }),
      resultSchema: z.object({ summary: z.string() }),
      fn: () => ({ summary: "done" }),
      repo: ({ input, result }) =>
        Repo.readWrite({ message: `${input.ticket}: ${result.summary}` }),
    });
    expect(readOnly.repo).toEqual({ mode: "readOnly" });
    expect(readWrite.repo).toEqual({
      mode: "readWrite",
      message: "{{input.ticket}}: {{result.summary}}",
    });
  });

  test("the removed none mode is a type error and throws", () => {
    expect(() =>
      defineCodeStep({
        ...base,
        fn: () => ({}),
        // @ts-expect-error none is not a current repository mode
        repo: { mode: "none" },
      }),
    ).toThrow(/repo mode must be readOnly, readWrite or commit/);
  });
});
