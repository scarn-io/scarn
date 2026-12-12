/**
 * This CLI install as a machine: the id kept in `~/.scarn/config.jsonc`
 * (created on first use), the hostname, and the CLI version. The worker sends
 * the report with work-signal token requests and the id with claims.
 */
import {
  createMachineReporter,
  getOrCreateMachineId,
  type MachineReporter,
} from "@scarn/worker";
import { resolveWorkerVersion } from "./worker-version";

export function createCliMachineReporter(): MachineReporter {
  return createMachineReporter({
    machineId: getOrCreateMachineId(),
    cliVersion: resolveWorkerVersion(),
  });
}
