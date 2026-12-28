import type { EnvVarSpec } from "@scarn/sdk/env-vars";
import type { OpenCodeMcpServers } from "../../../common/contracts/opencode-mcp";
import { planStepEnv, withInferredMcpEnv } from "./resolve-step-env";
import type { DryRunSecretAccessResult } from "./fetch-dry-run-secret-access";
import {
  partitionSecretNames,
  planDryRunSecretEnv,
  resolveSecretEnv,
  type DryRunSecretReport,
  type RequestProjectSecrets,
} from "./resolve-secret-env";

type PlanInput = {
  envVars: readonly EnvVarSpec[] | null | undefined;
  inputJson: unknown;
  /** `worker` vars read this (`.scarn/.env` over `process.env`); `secret` vars never do. */
  workerEnv: Readonly<Record<string, string | undefined>>;
  /** The run's `.scarn/.env`, where `secret` vars are looked up by secret name. */
  localEnvVars: Readonly<Record<string, string>> | undefined;
  opencodeMcpJson: OpenCodeMcpServers | null | undefined;
};

/** The step's vars and its MCP servers' declared `workerVars`, project secrets included. */
function withMcpWorkerVars(input: PlanInput): EnvVarSpec[] {
  return withInferredMcpEnv(input.envVars, [], input.opencodeMcpJson);
}

/**
 * A claimed run's step env: project secrets resolved first (one Scarn call at
 * most), every value handed to `onSecretValues` for masking before the plan,
 * and therefore the runtime, can use it.
 */
export async function planClaimedStepEnv(
  input: PlanInput & {
    requestSecrets: RequestProjectSecrets;
    onSecretValues?: ((values: readonly string[]) => void) | undefined;
  },
): Promise<ReturnType<typeof planStepEnv>> {
  const secrets = await resolveSecretEnv({
    ...input,
    envVars: withMcpWorkerVars(input),
  });
  input.onSecretValues?.(Object.values(secrets.values));
  return planStepEnv({
    ...input,
    projectSecrets: secrets.values,
    withheldSecrets: secrets.withheld,
  });
}

/**
 * A dry run's step env: never fetches values from Scarn; reports each
 * secret's source. When some secret would be requested from Scarn,
 * `loadSecretAccess` (if given) supplies what predicts whether a real run
 * would get it withheld; its `note` is returned when it could not.
 */
export async function planDryRunStepEnv(
  input: PlanInput & {
    loadSecretAccess?: (() => Promise<DryRunSecretAccessResult>) | undefined;
  },
): Promise<{
  plan: ReturnType<typeof planStepEnv>;
  secrets: DryRunSecretReport[];
  secretsNote?: string | undefined;
}> {
  const envVars = withMcpWorkerVars(input);
  const { toRequest } = partitionSecretNames(envVars, input.localEnvVars);
  const loaded =
    toRequest.length > 0 && input.loadSecretAccess
      ? await input.loadSecretAccess()
      : null;
  const dryRun = planDryRunSecretEnv(
    envVars,
    input.localEnvVars,
    loaded?.access ?? null,
  );
  return {
    plan: planStepEnv({ ...input, projectSecrets: dryRun.values }),
    secrets: dryRun.secrets,
    ...(loaded?.note ? { secretsNote: loaded.note } : {}),
  };
}
