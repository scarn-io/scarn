import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ListProjectRunsQueryInput } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import { identityUsers } from "@scarn/core/organizations/organization/infra/identity-org-read-model";
import { getDb } from "@/lib/db";
import { automations } from "@/lib/db/schema";
import { concurrentTest } from "tests/utils";
import {
  createOutsider,
  createRunsProject,
  listRuns,
  seedAutomation,
  seedPipeline,
  seedRun,
  seedStepDefinition,
  seedTask,
  seedVisit,
  seedWorkItem,
  type RunsProject,
} from "./project-runs-test-support";

const usernameOf = async (userId: string): Promise<string> => {
  const [row] = await getDb()
    .select({ username: identityUsers.username })
    .from(identityUsers)
    .where(eq(identityUsers.id, userId));
  if (!row?.username) throw new Error(`No username for ${userId}`);
  return row.username;
};

/** `query`: the Runs query language, resolved against the project's names. */
describe("project runs: query", () => {
  let project: RunsProject;
  const ids = {} as Record<"a" | "b" | "c" | "d" | "e", UuidV7>;
  let review: Awaited<ReturnType<typeof seedPipeline>>;
  let deploy: Awaited<ReturnType<typeof seedPipeline>>;
  let triage: Awaited<ReturnType<typeof seedStepDefinition>>;
  let parentKey: string;
  let automationKey: string;
  let memberName: string;
  let outsiderName: string;

  beforeAll(async () => {
    project = await createRunsProject();
    const { projectId, owner, member } = project;
    review = await seedPipeline(projectId, "Review");
    deploy = await seedPipeline(projectId, "Deploy");
    triage = await seedStepDefinition(projectId, "Triage");
    const automationId = await seedAutomation(projectId, "Nightly");
    const [automation] = await getDb()
      .select({ key: automations.key })
      .from(automations)
      .where(eq(automations.id, automationId));
    automationKey = automation?.key ?? "";
    const parent = await seedWorkItem({ projectId, title: "Epic" });
    parentKey = parent.platformKey;
    const child = await seedWorkItem({
      projectId,
      title: "Child story",
      parentWorkItemId: parent.id,
    });
    const other = await seedWorkItem({ projectId, title: "Unrelated" });
    memberName = await usernameOf(member.userId);
    outsiderName = await usernameOf((await createOutsider()).userId);

    ids.a = await seedRun({
      projectId,
      pipeline: review,
      workItemId: parent.id,
      status: "active",
      minute: 1,
      triggeredByUserId: owner.userId,
    });
    await seedVisit({
      runId: ids.a,
      nodeId: "build",
      nodeKind: "step",
      status: "active",
    });
    ids.b = await seedRun({
      projectId,
      pipeline: deploy,
      workItemId: null,
      status: "failed",
      minute: 2,
      error: { name: "Boom", message: "It blew up" },
      automationId,
    });
    ids.c = await seedTask({
      projectId,
      workItemId: child.id,
      status: "queued",
      minute: 3,
      startedByUserId: member.userId,
    });
    ids.d = await seedTask({
      projectId,
      workItemId: other.id,
      status: "succeeded",
      minute: 4,
      stepDefinitionId: triage,
      startedByUserId: member.userId,
    });
    ids.e = await seedRun({
      projectId,
      pipeline: review,
      workItemId: null,
      status: "succeeded",
      minute: 5,
    });
  });

  const list = (query: ListProjectRunsQueryInput) =>
    listRuns(project.owner, project.projectId, query);

  type Key = keyof typeof ids;

  /** The rows `query` lists (as letters, sorted) and its problems. */
  const run = async (query: string, extra: ListProjectRunsQueryInput = {}) => {
    const page = await list({ ...extra, query });
    const letters = (Object.keys(ids) as Key[]).filter((key) =>
      page.runs.some((row) => row.id === ids[key]),
    );
    return { rows: letters, problems: page.problems };
  };

  const rows = async (query: string, extra?: ListProjectRunsQueryInput) =>
    (await run(query, extra)).rows;

  concurrentTest("pipeline: and step: match by name or id", async () => {
    expect(await rows("pipeline:Review")).toEqual(["a", "e"]);
    expect(await rows("pipeline:review")).toEqual(["a", "e"]);
    expect(await rows(`pipeline:${review.id}`)).toEqual(["a", "e"]);
    expect(await rows("pipeline:Review,Deploy")).toEqual(["a", "b", "e"]);
    expect(await rows("-pipeline:Review")).toEqual(["b", "c", "d"]);
    expect(await rows("step:Triage")).toEqual(["d"]);
  });

  concurrentTest("an id matches under pipeline: or step: alike", async () => {
    expect(await run(`pipeline:${triage}`)).toEqual({
      rows: ["d"],
      problems: [],
    });
    expect(await run(`step:${review.id}`)).toEqual({
      rows: ["a", "e"],
      problems: [],
    });
    expect(await rows("pipeline:Triage")).toEqual([]);
  });

  concurrentTest("kind:, outcome: and status buckets", async () => {
    expect(await rows("kind:task")).toEqual(["c"]);
    expect(await rows("kind:pipeline,step")).toEqual(["a", "b", "d", "e"]);
    expect(await rows("-kind:pipeline")).toEqual(["c", "d"]);
    expect(await rows("outcome:Boom")).toEqual(["b"]);
    expect(await rows("is:in-progress")).toEqual(["a", "c"]);
    expect(await rows("is:finished")).toEqual(["b", "d", "e"]);
    expect(await rows("is:finished -status:failed")).toEqual(["d", "e"]);
    expect(await rows("status:done")).toEqual(["d", "e"]);
    expect(await rows("is:in-progress status:done")).toEqual([]);
  });

  concurrentTest(
    "by: takes @me, usernames, automations and scheduled",
    async () => {
      expect(await rows("by:@me")).toEqual(["a"]);
      expect(await rows(`by:${memberName}`)).toEqual(["c", "d"]);
      expect(await rows(`by:${memberName.toUpperCase()}`)).toEqual(["c", "d"]);
      expect(await rows("by:Nightly")).toEqual(["b"]);
      expect(await rows(`by:${automationKey}`)).toEqual(["b"]);
      expect(await rows(`by:@me,${memberName}`)).toEqual(["a", "c", "d"]);
      expect(await rows("-by:@me")).toEqual(["b", "c", "d", "e"]);
      expect(await rows("by:scheduled")).toEqual([]);
    },
  );

  concurrentTest("item: includes children; no:item", async () => {
    expect(await rows(`item:${parentKey}`)).toEqual(["a", "c"]);
    expect(await rows(`-item:${parentKey}`)).toEqual(["b", "d", "e"]);
    expect(await rows("no:item")).toEqual(["b", "e"]);
    expect(await rows("-no:item")).toEqual(["a", "c", "d"]);
  });

  concurrentTest("created: and updated: ranges", async () => {
    expect(await rows("created:2026-05-01")).toEqual(["a", "b", "c", "d", "e"]);
    expect(await rows("created:>2026-05-01")).toEqual([]);
    expect(await rows("updated:<2026-05-01")).toEqual([]);
    expect(await rows("-created:>2026-05-01")).toHaveLength(5);
  });

  concurrentTest("free text is the search; negated words exclude", async () => {
    expect(await rows("Unrelated")).toEqual(["d"]);
    expect(await rows("review -epic")).toEqual(["e"]);
  });

  concurrentTest("node: with one pipeline", async () => {
    expect(await run("pipeline:Review node:build")).toEqual({
      rows: ["a"],
      problems: [],
    });
  });

  concurrentTest(
    "node: without exactly one pipeline is a problem, not a 422",
    async () => {
      const { rows: listed, problems } = await run("node:build");
      expect(listed).toHaveLength(5);
      expect(problems).toEqual(["“node:” needs exactly one pipeline:"]);
    },
  );

  concurrentTest("names that match nothing are problems", async () => {
    expect(await run("pipeline:Shipit")).toEqual({
      rows: [],
      problems: ["No pipeline named “Shipit”"],
    });
    expect(await run("pipeline:Review,Shipit")).toEqual({
      rows: ["a", "e"],
      problems: ["No pipeline named “Shipit”"],
    });
    const negated = await run("-pipeline:Shipit");
    expect(negated.rows).toHaveLength(5);
    expect(negated.problems).toEqual(["No pipeline named “Shipit”"]);
    expect(await run("step:Nope item:#nope")).toEqual({
      rows: [],
      problems: ["No step named “Nope”", "No work item “#nope”"],
    });
    expect((await run(`by:${outsiderName}`)).problems).toEqual([
      `No member or automation named “${outsiderName}”`,
    ]);
    expect((await run("foo:bar kind:task")).problems).toEqual([
      "Unknown qualifier “foo:”",
    ]);
  });

  concurrentTest("query ANDs with the structured parameters", async () => {
    expect(await rows("pipeline:Review", { whatRan: deploy.id })).toEqual([]);
    expect(await rows("pipeline:Review", { whatRan: review.id })).toEqual([
      "a",
      "e",
    ]);
    expect(await rows("pipeline:Review", { status: "finished" })).toEqual([
      "e",
    ]);
    expect(await rows("kind:pipeline", { q: "Epic" })).toEqual(["a"]);
    expect(await rows("by:@me", { startedBy: "me" })).toEqual(["a"]);
    expect(await rows("-by:@me", { startedBy: "me" })).toEqual([]);
  });

  concurrentTest("sort: orders and pages the list", async () => {
    const first = await list({ query: "sort:created-asc", limit: 2 });
    expect(first.runs.map((row) => row.id)).toEqual([ids.a, ids.b]);
    const second = await list({
      query: "sort:created-asc",
      limit: 2,
      before: first.nextCursor ?? "",
    });
    expect(second.runs.map((row) => row.id)).toEqual([ids.c, ids.d]);
    const structured = await list({
      query: "sort:created-asc",
      sort: "updated-desc",
    });
    expect(structured.runs[0]?.id).toBe(ids.a);
    expect(structured.problems).toEqual([]);
  });
});
