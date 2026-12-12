import { expect, test } from "bun:test";
import { fixedTimeProvider } from "tests/utils";
import { githubEventProcessingDeps } from "@scarn/api/http/routes/github-integration";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import { sweepInboundEvents } from "@/integrations/inbound-events/application/sweep-inbound-events";
import { createGitHubDispatchHarness } from "./github-dispatch-test-support";

const { context, setup, publish, receive, decisions, eventRow } =
  createGitHubDispatchHarness();

test("a sweep holding a delivery claim makes an explicit processor skip before decisions exist", async () => {
  const fixture = await setup();
  await publish(fixture);
  const id = await receive(fixture.installationId);
  const deps = githubEventProcessingDeps(context());
  const row = await eventRow(id);
  if (!row) throw new Error("Expected stored delivery before sweep");
  const claimed = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  const repo = Object.create(deps.inboundEventRepo) as typeof deps.inboundEventRepo;
  repo.claimReceived = async (...args) => {
    const claimedRow = await deps.inboundEventRepo.claimReceived(...args);
    if (claimedRow) {
      claimed.resolve(undefined);
      await release.promise;
    }
    return claimedRow;
  };
  const sweep = sweepInboundEvents(
    { limit: 100 },
    {
      ...deps,
      timeProvider: fixedTimeProvider(new Date(row.receivedAt.getTime() + 180_000)),
      inboundEventRepo: {
        listStaleReceivedIds: async (...args) =>
          (await deps.inboundEventRepo.listStaleReceivedIds(...args)).filter(
            (candidate) => candidate === id,
          ),
      },
      sources: [
        {
          source: "github",
          process: (eventId) =>
            processGitHubEvent(eventId, { ...deps, inboundEventRepo: repo }),
        },
      ],
    },
  );
  await claimed.promise;
  try {
    expect(await processGitHubEvent(id, deps)).toBe("skipped");
    expect(await decisions(id)).toEqual([]);
    expect(await eventRow(id)).toMatchObject({ status: "received" });
  } finally {
    release.resolve(undefined);
    await sweep;
  }
  expect(await decisions(id)).toMatchObject([{ outcome: "started" }]);
});
