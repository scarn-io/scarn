/** Code for each kind of step: `defineStep`, an MCP tool step, or a package factory call. */
import { isDeepStrictEqual } from "node:util";
import { Features } from "../definitions/steps/step-features";
import { workItemPrompt } from "../definitions/steps/work-item-features";
import {
  array,
  arrow,
  call,
  json,
  member,
  object,
  ref,
  type Expr,
} from "./code-ir";
import {
  ANY_OBJECT_SCHEMA,
  fail,
  MODULES,
  PASS_THROUGH_ARGS_TEMPLATE,
  SDK,
  sdk,
  type BodyView,
  type HealthCheckWire,
  type McpServerWire,
  type PackageEntrypointWire,
} from "./custom-setup-model";
import {
  envVars,
  environmentExpr,
  nonEmpty,
  optionsExpr,
  repoExpr,
  schemaExpr,
} from "./custom-setup-values";

/** Shared by agent and MCP tool steps. */
function commonOptions(body: BodyView): Record<string, Expr | undefined> {
  if (body.concurrencyGroups.length > 0) {
    fail(
      body.key,
      `named concurrency groups (${body.concurrencyGroups.join(", ")}) can't be rendered; their limits aren't part of the setup.`,
    );
  }
  return {
    key: json(body.key),
    name: json(body.name),
    description: body.description === null ? undefined : json(body.description),
    status: json(body.status),
    environment: environmentExpr(body.environment),
    repo: repoExpr(body.repo),
    errors: nonEmpty(body.errors),
    retry: nonEmpty(body.retry),
    concurrency: body.concurrency == null ? undefined : json(body.concurrency),
  };
}

/**
 * The prompt without the grants' sections, which `Features.workItems.*` adds
 * back. Files grants add no section: the run's prompt describes them.
 */
function basePrompt(body: BodyView): string {
  const prompt = body.prompt ?? "";
  const grants = body.grants.filter((grant) => grant.resource !== "files");
  if (grants.length === 0) return prompt;
  const suffix = grants
    .map((grant) =>
      grant.resource === "store"
        ? fail(
            body.key,
            `grant store:${grant.action} is for code steps only, so it can't be rendered on this step.`,
          )
        : workItemPrompt(grant),
    )
    .join("\n\n");
  if (prompt === suffix) return "";
  if (prompt.endsWith(`\n\n${suffix}`)) {
    return prompt.slice(0, prompt.length - suffix.length - 2);
  }
  return fail(
    body.key,
    "the prompt doesn't end with its work item grants' sections, so the grants can't be rendered as Features.workItems.",
  );
}

function grantExpr(key: string, grant: BodyView["grants"][number]): Expr {
  const { resource, action, ...options } = grant;
  if (resource === "files") {
    return call(member(sdk("Features"), "files", action), json(options));
  }
  if (!(action in Features.workItems)) {
    fail(key, `grant ${resource}:${action} has no Features builder.`);
  }
  return call(member(sdk("Features"), "workItems", action), json(options));
}

/** Splits the leading MCP checks off onto their servers, as `defineMcp` puts them first. */
function splitHealthChecks(body: BodyView): {
  serverChecks: Map<string, Record<string, Record<string, unknown>>>;
  own: HealthCheckWire[];
} {
  const servers = body.opencodeMcpJson ?? {};
  const serverChecks = new Map<
    string,
    Record<string, Record<string, unknown>>
  >();
  const checks = body.healthChecksJson ?? [];
  let index = 0;
  for (; index < checks.length; index += 1) {
    const check = checks[index];
    const server = check?.mcp;
    if (
      check === undefined ||
      check.kind !== "tool" ||
      server === undefined ||
      !(server in servers) ||
      typeof check.name !== "string" ||
      !check.name.startsWith(`${server}.`)
    ) {
      break;
    }
    const { name } = check;
    const rest = Object.fromEntries(
      Object.entries(check).filter(
        ([field]) => field !== "kind" && field !== "mcp" && field !== "name",
      ),
    );
    const byName = serverChecks.get(server) ?? {};
    byName[name.slice(server.length + 1)] = rest;
    serverChecks.set(server, byName);
  }
  return { serverChecks, own: checks.slice(index) };
}

function mcpExpr(
  key: string,
  server: McpServerWire,
  checks: Record<string, Record<string, unknown>> | undefined,
): Expr {
  const { type, name, workerVars, ...fields } = server;
  const config: Record<string, Expr | undefined> = {
    type: json(type),
    name: json(type === "ref" ? (name ?? key) : key),
  };
  for (const [field, value] of Object.entries(fields)) {
    config[field] = json(value);
  }
  config["vars"] = envVars(workerVars, true);
  config["healthChecks"] =
    checks === undefined
      ? undefined
      : object(
          Object.fromEntries(
            Object.entries(checks).map(([n, c]) => [n, json(c)]),
          ),
        );
  return call(sdk("defineMcp"), object(config));
}

function agentStepExpr(body: BodyView): Expr {
  const { serverChecks, own } = splitHealthChecks(body);
  const servers = Object.entries(body.opencodeMcpJson ?? {});
  const features = [
    ...body.grants.map((grant) => grantExpr(body.key, grant)),
    ...(body.saveOutputs ?? []).map((rule) =>
      call(member(sdk("Features"), "files", "saveOutputs"), json(rule)),
    ),
    ...(body.grantRequests
      ? [call(member(sdk("Features"), "grantRequests"))]
      : []),
  ];
  return call(
    sdk("defineStep"),
    object({
      ...commonOptions(body),
      agentPrompt: json(basePrompt(body)),
      input: isDeepStrictEqual(body.inputSchemaJson, ANY_OBJECT_SCHEMA)
        ? undefined
        : schemaExpr(body.inputSchemaJson),
      result:
        body.resultSchemaJson === null
          ? undefined
          : schemaExpr(body.resultSchemaJson),
      features: features.length > 0 ? array(features) : undefined,
      mcps:
        servers.length > 0
          ? object(
              Object.fromEntries(
                servers.map(([key, server]) => [
                  key,
                  mcpExpr(key, server, serverChecks.get(key)),
                ]),
              ),
            )
          : undefined,
      healthChecks: own.length > 0 ? json(own) : undefined,
      turns:
        body.maxTurns === null
          ? undefined
          : json({ until: "finished", max: body.maxTurns }),
    }),
  );
}

function mcpToolStepExpr(body: BodyView): Expr {
  const toolCall = body.toolCallJson;
  if (toolCall === undefined)
    return fail(body.key, "an MCP tool step without a tool call.");
  const server = body.opencodeMcpJson?.[toolCall.server];
  if (server === undefined) {
    return fail(
      body.key,
      `its tool's server "${toolCall.server}" isn't among its MCP servers.`,
    );
  }
  const passThrough = toolCall.argsTemplate === PASS_THROUGH_ARGS_TEMPLATE;
  const catalog = call(
    sdk("mcpToolCatalog"),
    object({
      source: json({ server: toolCall.server }),
      tools: object({
        tool: call(
          sdk("mcpTool"),
          object({
            name: json(toolCall.tool),
            input: schemaExpr(toolCall.toolSchemas.input),
            output:
              toolCall.toolSchemas.output === null
                ? undefined
                : schemaExpr(toolCall.toolSchemas.output),
          }),
        ),
      }),
    }),
  );
  const handle = call(
    member(mcpExpr(toolCall.server, server, undefined), "withTools"),
    catalog,
  );
  return call(
    member(handle, "tools", "tool", "step"),
    object({
      ...commonOptions(body),
      inputSchema: passThrough ? undefined : schemaExpr(body.inputSchemaJson),
      args: passThrough ? undefined : arrow(json(toolCall.argsTemplate)),
    }),
  );
}

export function packageEntrypointOf(body: BodyView): PackageEntrypointWire {
  const entrypoint = body.entrypointJson as
    (Partial<PackageEntrypointWire> & { sourceFile?: unknown }) | null;
  if (entrypoint?.kind !== "package") {
    return fail(
      body.key,
      entrypoint?.sourceFile !== undefined
        ? `a code step defined in ${JSON.stringify(entrypoint.sourceFile)} already lives in the repo, so it isn't rendered.`
        : "a code step without a package entrypoint can't be rendered.",
    );
  }
  return entrypoint as PackageEntrypointWire;
}

function codeStepExpr(body: BodyView): Expr {
  const entrypoint = packageEntrypointOf(body);
  const module = `${entrypoint.package}/${entrypoint.module}`;
  if (entrypoint.package !== SDK || MODULES[module] === undefined) {
    fail(
      body.key,
      `the package factory module "${module}" isn't one the renderer knows.`,
    );
  }
  return call(ref(module, entrypoint.factory), optionsExpr(entrypoint.options));
}

export function stepExpr(body: BodyView): Expr {
  switch (body.kind) {
    case "user_defined":
      return agentStepExpr(body);
    case "mcp_tool":
      return mcpToolStepExpr(body);
    case "code":
      return codeStepExpr(body);
  }
}
