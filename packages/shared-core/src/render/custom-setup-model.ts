/** The custom setup renderer's view of a stored step, and the modules its code may use. */
import {
  automationFromDocument,
  defineStep,
  Env,
  Features,
  jsonSchema,
  mcpTool,
  mcpToolCatalog,
  pipelineFromDocument,
  Repo,
  Runtime,
} from "@scarn/sdk";
import { Auth, defineConnector, Mcp } from "@scarn/sdk/connectors";
import * as libraryGithub from "@scarn/sdk/library/github";
import * as libraryJira from "@scarn/sdk/library/jira";
import type { Grant } from "@scarn/sdk/steps";
import { ref, type Expr } from "./code-ir";
import { RenderError } from "./render-library-setup";

export const SDK = "@scarn/sdk";

type SdkRootExport =
  | "automationFromDocument"
  | "defineStep"
  | "Env"
  | "Features"
  | "jsonSchema"
  | "mcpTool"
  | "mcpToolCatalog"
  | "pipelineFromDocument"
  | "Repo"
  | "Runtime";

const SDK_ROOT_EXPORTS: Readonly<Record<SdkRootExport, unknown>> = {
  automationFromDocument,
  defineStep,
  Env,
  Features,
  jsonSchema,
  mcpTool,
  mcpToolCatalog,
  pipelineFromDocument,
  Repo,
  Runtime,
};

/** What rendered code may import, by module. */
export const MODULES: Readonly<
  Record<string, Readonly<Record<string, unknown>>>
> = {
  [SDK]: SDK_ROOT_EXPORTS,
  [`${SDK}/connectors`]: { Auth, defineConnector, Mcp },
  [`${SDK}/library/github`]: libraryGithub,
  [`${SDK}/library/jira`]: libraryJira,
};

export const sdk = (name: SdkRootExport): Expr => ref(SDK, name);

export type EnvVarWire = {
  readonly name: string;
  readonly source: "value" | "inherit" | "secret";
  readonly value?: string;
  readonly secret?: boolean;
  readonly from?: string;
  readonly optional?: boolean;
  readonly default?: string;
  readonly secretName?: string;
  readonly mcp?: string;
  readonly applies?: string;
};

export type EnvironmentWire =
  | null
  | { kind: "named"; name: string }
  | {
      kind: "inline";
      runtime?: { kind: string; config?: string; id?: string; ref?: string };
      envJson: EnvVarWire[] | null;
    };

export type HealthCheckWire = Record<string, unknown> & {
  kind?: string;
  mcp?: string;
  name?: string;
};

export type McpServerWire = Record<string, unknown> & {
  type: "ref" | "local" | "remote";
  name?: string;
  workerVars?: EnvVarWire[];
};

export type ToolCallWire = {
  server: string;
  tool: string;
  argsTemplate: unknown;
  toolSchemas: { input: unknown; output: unknown };
};

export type PackageEntrypointWire = {
  kind: "package";
  package: string;
  module: string;
  factory: string;
  options: Record<string, unknown>;
};

/** The upsert body's fields the renderer reads, loosely typed. */
export type BodyView = {
  key: string;
  name: string;
  description: string | null;
  prompt: string | null;
  kind: "user_defined" | "code" | "mcp_tool";
  status: string;
  entrypointJson: unknown;
  environment: EnvironmentWire;
  repo?: Record<string, unknown> & { mode: string };
  inputSchemaJson: Record<string, unknown>;
  resultSchemaJson: Record<string, unknown> | null;
  opencodeMcpJson: Record<string, McpServerWire> | null;
  healthChecksJson: HealthCheckWire[] | null;
  errors: string[];
  retry: unknown[];
  maxTurns: number | null;
  concurrency: unknown;
  concurrencyGroups: string[];
  grants: (Grant & Record<string, unknown>)[];
  grantRequests: boolean;
  saveOutputs?: { from: string; to: string }[];
  toolCallJson?: ToolCallWire;
};

export const ANY_OBJECT_SCHEMA = { type: "object" };
export const PASS_THROUGH_ARGS_TEMPLATE = "{{input}}";

export function fail(key: string, reason: string): never {
  throw new RenderError(`Step "${key}": ${reason}`);
}
