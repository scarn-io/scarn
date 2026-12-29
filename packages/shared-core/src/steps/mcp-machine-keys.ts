/**
 * Scarn-only `machineKeys` on a compiled `remote` server entry (plan
 * decision 18, phase 6): how a machine serves the connector with its own
 * key instead of the project connection. One entry per `apiKey` method, in
 * `auth` order. Templates and variable names only, never values:
 *
 * - `method`: the method's id in the connector's `auth`.
 * - `url`: the backend URL template; `{option}` names an entry of `options`.
 * - `headers`: the method's header templates over its fields (`{field}`) and
 *   the options (`{option}`).
 * - `envNames`: each field's variable, `{ field: ENV_NAME }`. A machine
 *   whose environment sets all of them uses the method.
 * - `options`: the connector's options the templates may name: the variable
 *   a machine sets to pick a choice, the default and the choices.
 *
 * Resolution removes it before anything reaches OpenCode.
 */
import { z } from "zod";
import { ENV_VAR_NAME_PATTERN } from "../environment/env-vars";

export const mcpMachineKeyOptionSchema = z
  .strictObject({
    env: z.string().regex(ENV_VAR_NAME_PATTERN).optional(),
    default: z.string(),
    choices: z.array(z.string()).min(1),
  })
  .meta({
    id: "McpMachineKeyOption",
    description:
      "A connector option a machine key's templates name: the variable a machine sets to pick a choice, the default and the choices.",
  });

export const mcpMachineKeySchema = z
  .strictObject({
    method: z.string().min(1),
    url: z.string(),
    headers: z.record(z.string(), z.string()),
    envNames: z.record(z.string(), z.string().regex(ENV_VAR_NAME_PATTERN)),
    options: z.record(z.string(), mcpMachineKeyOptionSchema).optional(),
  })
  .meta({
    id: "McpMachineKey",
    description:
      "How a machine serves a connection-auth server with its own key: URL and header templates and the variables they read. Names only, never values.",
  });

export const mcpMachineKeysSchema = z.array(mcpMachineKeySchema).max(16);

export type McpMachineKeyOption = z.infer<typeof mcpMachineKeyOptionSchema>;
export type McpMachineKey = z.infer<typeof mcpMachineKeySchema>;
