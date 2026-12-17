import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { AnalyticsPort } from "@/lib/analytics/analytics-port";
import { recordMachineReport } from "@/machines/machine/application/record-machine-report";
import type { MachineReport } from "@/machines/machine/domain/machine";

/**
 * A repo that, like the real one, reports `inserted` only the first time it
 * sees a machine id, plus an analytics sink that keeps every capture.
 */
const fakes = () => {
  const seen = new Set<string>();
  const captured: { distinctId: string; event: string; properties: unknown }[] =
    [];
  const analytics: AnalyticsPort = {
    capture: (distinctId, event, properties) => {
      captured.push({ distinctId, event, properties });
    },
  };
  const machineRepo = {
    recordReport: (report: MachineReport) => {
      const inserted = !seen.has(report.machineId);
      seen.add(report.machineId);
      return Promise.resolve({ inserted });
    },
  };
  return { deps: { machineRepo, analytics }, captured };
};

describe("recordMachineReport", () => {
  concurrentTest(
    "sends machine_first_seen only for a machine's first report",
    async () => {
      const userId = createUuidV7();
      const projectId = createUuidV7();
      const { deps, captured } = fakes();
      const input = {
        machineId: "m-1",
        machineName: "dev-laptop",
        cliVersion: "1.4.0",
        providers: { ids: ["openai"], defaultModel: null },
      };

      await recordMachineReport(userId, projectId, input, deps);
      await recordMachineReport(userId, projectId, input, deps);

      expect(captured).toEqual([
        {
          distinctId: userId,
          event: "machine_first_seen",
          properties: {
            project_id: projectId,
            cli_version: "1.4.0",
            providers: ["openai"],
          },
        },
      ]);
    },
  );

  concurrentTest(
    "sends null and no providers when the report leaves them out",
    async () => {
      const userId = createUuidV7();
      const projectId = createUuidV7();
      const { deps, captured } = fakes();

      await recordMachineReport(userId, projectId, { machineId: "m-2" }, deps);

      expect(captured[0]?.properties).toEqual({
        project_id: projectId,
        cli_version: null,
        providers: [],
      });
    },
  );

  concurrentTest(
    "a report with no machine id records and sends nothing",
    async () => {
      const { deps, captured } = fakes();

      const machineId = await recordMachineReport(
        createUuidV7(),
        createUuidV7(),
        {},
        deps,
      );

      expect(machineId).toBeNull();
      expect(captured).toEqual([]);
    },
  );

  concurrentTest(
    "passes the project's machine overrides to the repo, null when omitted",
    async () => {
      const reports: MachineReport[] = [];
      const deps = {
        ...fakes().deps,
        machineRepo: {
          recordReport: (report: MachineReport) => {
            reports.push(report);
            return Promise.resolve({ inserted: false });
          },
        },
      };
      const overrides = [
        {
          connectorId: "datadog",
          methodId: "keys",
          envNames: ["DD_API_KEY", "DD_APPLICATION_KEY"],
        },
      ];
      const userId = createUuidV7();
      const projectId = createUuidV7();

      await recordMachineReport(
        userId,
        projectId,
        { machineId: "m-3", connectorOverrides: overrides },
        deps,
      );
      await recordMachineReport(userId, projectId, { machineId: "m-3" }, deps);

      expect(reports.map((report) => report.connectorOverrides)).toEqual([
        overrides,
        null,
      ]);
    },
  );
});
