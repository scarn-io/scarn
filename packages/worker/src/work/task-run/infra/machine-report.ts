import { hostname } from "node:os";
import {
  listConnectors,
  machineOverrideNames,
  type MachineOverrideNames,
} from "@scarn/sdk/connectors";
import {
  checkOpencodeProviderCredentials,
  type CheckOpencodeProviderCredentialsInput,
} from "../../../runtime/host-opencode-tui/application/check-opencode-provider-credentials";

/**
 * What the worker tells the server about its machine with each work-signal
 * token request: the CLI install's id and name, the CLI version, and the AI
 * providers it can use. Providers are names only, never credentials. Matches
 * the server's `machineReportInputSchema`.
 */
export type MachineReport = {
  machineId: string;
  machineName?: string | undefined;
  cliVersion?: string | undefined;
  providers?: MachineProviders | undefined;
  /**
   * The project's machine overrides (ADR 0035 decision 11): the connectors
   * this project's `.scarn/.env` serves with the machine's own key, by
   * method and variable names, never values. Omitted keeps the stored ones.
   */
  connectorOverrides?: MachineOverrideNames[] | undefined;
};

export type MachineProviders = {
  ids: string[];
  defaultModel: string | null;
};

/** Builds a fresh {@link MachineReport}; providers are re-checked each call. */
export type MachineReporter = {
  machineId: string;
  report(): Promise<MachineReport>;
};

const MAX_PROVIDERS = 16;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MODEL_PATTERN = /^[A-Za-z0-9._:/@-]{1,200}$/;
const MACHINE_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

function truncate(value: string | undefined, max: number) {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/**
 * Maps the provider names a credential check found, and `AGENT_DEFAULT_MODEL`,
 * to the report's `providers`. Names are lowercased; anything the server would
 * reject is dropped rather than failing the token request.
 */
export function toMachineProviders(
  providerNames: readonly string[],
  env: NodeJS.ProcessEnv,
): MachineProviders {
  const ids = [
    ...new Set(
      providerNames
        .map((name) => name.trim().toLowerCase())
        .filter((id) => PROVIDER_ID_PATTERN.test(id)),
    ),
  ].slice(0, MAX_PROVIDERS);
  const model = env["AGENT_DEFAULT_MODEL"]?.trim();
  return {
    ids,
    defaultModel: model && MODEL_PATTERN.test(model) ? model : null,
  };
}

export type CreateMachineReporterInput = {
  machineId: string;
  /** Defaults to the hostname. */
  machineName?: string | undefined;
  cliVersion?: string | undefined;
  /** Env override (tests). Read at each report. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv | undefined;
  /** Host home dir override (tests). */
  homeDir?: string | undefined;
  /** Injected credential loader (tests). */
  loadCredentials?: CheckOpencodeProviderCredentialsInput["loadCredentials"];
};

export function createMachineReporter(
  input: CreateMachineReporterInput,
): MachineReporter {
  const machineId = input.machineId.trim();
  if (!MACHINE_ID_PATTERN.test(machineId)) {
    throw new Error(`Invalid machine id: ${machineId}`);
  }
  const machineName = truncate(input.machineName ?? hostname(), 200);
  const cliVersion = truncate(input.cliVersion, 64);

  return {
    machineId,
    report: async () => {
      const env = input.env ?? process.env;
      return {
        machineId,
        machineName,
        cliVersion,
        providers: await readProviders(env, input),
      };
    },
  };
}

/** `undefined` when the check fails, which keeps the server's stored value. */
async function readProviders(
  env: NodeJS.ProcessEnv,
  input: CreateMachineReporterInput,
): Promise<MachineProviders | undefined> {
  try {
    const check = await checkOpencodeProviderCredentials({
      env,
      homeDir: input.homeDir,
      loadCredentials: input.loadCredentials,
    });
    return toMachineProviders(check.ok ? check.providers : [], env);
  } catch {
    return undefined;
  }
}

/**
 * The machine overrides a project's host `.scarn/.env` serves, for its
 * report; `undefined` when the file can't be read, which keeps the server's
 * stored value.
 */
export async function readConnectorOverrides(
  readLocalEnv: () => Promise<Readonly<Record<string, string>>>,
): Promise<MachineOverrideNames[] | undefined> {
  try {
    return machineOverrideNames(listConnectors(), await readLocalEnv());
  } catch {
    return undefined;
  }
}
