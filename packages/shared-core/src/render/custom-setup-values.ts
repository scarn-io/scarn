/** Code for a step's values: env vars, runtime, repo, schemas and factory options. */
import { containsInputToken } from "@scarn/shared-core/environment";
import { isSecretLookingEnvName } from "@scarn/sdk/steps";
import { array, call, json, member, object, type Expr } from "./code-ir";
import {
  sdk,
  type BodyView,
  type EnvVarWire,
  type EnvironmentWire,
} from "./custom-setup-model";

export function envEntry(spec: EnvVarWire, applies: string | undefined): Expr {
  const appliesOpt =
    applies !== undefined && applies !== "agent" ? { applies } : {};
  switch (spec.source) {
    case "value": {
      const value = spec.value ?? "";
      const looksSecret =
        isSecretLookingEnvName(spec.name) && !containsInputToken(value);
      if (spec.secret !== true && !looksSecret && applies === undefined) {
        return json(value);
      }
      return call(
        member(sdk("Env"), "value"),
        json({
          value,
          ...(spec.secret === true ? { secret: true } : {}),
          ...(looksSecret && spec.secret !== true
            ? { unsafeAllowStatic: true }
            : {}),
          ...appliesOpt,
        }),
      );
    }
    case "inherit": {
      const opts = {
        ...(spec.from !== undefined && spec.from !== spec.name
          ? { from: spec.from }
          : {}),
        ...(spec.secret === true ? { secret: true } : {}),
        ...(spec.optional === true ? { optional: true } : {}),
        ...(spec.default !== undefined ? { default: spec.default } : {}),
        ...appliesOpt,
      };
      return Object.keys(opts).length > 0
        ? call(member(sdk("Env"), "inherit"), json(opts))
        : call(member(sdk("Env"), "inherit"));
    }
    case "secret":
      return call(
        member(sdk("Env"), "secret"),
        json(spec.secretName),
        ...(Object.keys(appliesOpt).length > 0 ? [json(appliesOpt)] : []),
      );
  }
}

export function envVars(
  specs: readonly EnvVarWire[] | null | undefined,
  forMcp: boolean,
): Expr | undefined {
  if (specs == null || specs.length === 0) return undefined;
  return object(
    Object.fromEntries(
      specs.map((spec) => [
        spec.name,
        envEntry(spec, forMcp ? undefined : spec.applies),
      ]),
    ),
  );
}

export function runtimeExpr(
  runtime: NonNullable<Extract<EnvironmentWire, { kind: "inline" }>["runtime"]>,
): Expr {
  switch (runtime.kind) {
    case "devcontainer":
      return runtime.config === undefined
        ? call(member(sdk("Runtime"), "devcontainer"))
        : call(
            member(sdk("Runtime"), "devcontainer"),
            json({ config: runtime.config }),
          );
    case "host":
      return call(member(sdk("Runtime"), "host"));
    case "managed":
      return call(member(sdk("Runtime"), "managed", String(runtime.id)));
    case "image":
      if (runtime.ref !== undefined) {
        return call(member(sdk("Runtime"), "image"), json(runtime.ref));
      }
      return json(runtime);
    default:
      return json(runtime);
  }
}

export function environmentExpr(
  environment: EnvironmentWire,
): Expr | undefined {
  if (environment === null) return undefined;
  if (environment.kind === "named") return json(environment.name);
  return object({
    runtime:
      environment.runtime === undefined
        ? undefined
        : runtimeExpr(environment.runtime),
    vars: envVars(environment.envJson, false),
  });
}

export function repoExpr(repo: BodyView["repo"]): Expr | undefined {
  if (repo === undefined) return undefined;
  if (repo.mode === "commit") {
    const { sha, gitCredentials } = repo;
    return call(
      member(sdk("Repo"), "commit"),
      json(sha),
      ...(gitCredentials === undefined ? [] : [json({ gitCredentials })]),
    );
  }
  const { mode, ...rest } = repo;
  if (mode !== "readOnly" && mode !== "readWrite") return json(repo);
  return Object.keys(rest).length > 0
    ? call(member(sdk("Repo"), mode), json(rest))
    : call(member(sdk("Repo"), mode));
}

// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
export const schemaExpr = (schema: unknown): Expr =>
  call(sdk("jsonSchema"), json(schema));

export function nonEmpty(
  values: readonly unknown[] | null | undefined,
): Expr | undefined {
  return values != null && values.length > 0 ? json(values) : undefined;
}

/**
 * Factory options as code: `Env` helper values, which the stored options keep
 * as their JSON (`{ kind: "secret", secretName, applies }`), become `Env.*`
 * calls again so the factory accepts them.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
export function optionsExpr(value: unknown): Expr {
  if (Array.isArray(value)) {
    return value.some((item) => optionsExpr(item).t !== "json")
      ? array(value.map(optionsExpr))
      : json(value);
  }
  if (typeof value !== "object" || value === null) return json(value);
  const record = value as Record<string, unknown>;
  if (record["kind"] === "secret" && typeof record["secretName"] === "string") {
    const applies = record["applies"];
    return call(
      member(sdk("Env"), "secret"),
      json(record["secretName"]),
      ...(applies !== undefined && applies !== "agent"
        ? [json({ applies })]
        : []),
    );
  }
  if (record["kind"] === "inherit") {
    const opts = Object.fromEntries(
      Object.entries(record).filter(
        ([field, v]) =>
          field !== "kind" &&
          v !== undefined &&
          !(field === "applies" && v === "agent") &&
          !((field === "secret" || field === "optional") && v === false),
      ),
    );
    return Object.keys(opts).length > 0
      ? call(member(sdk("Env"), "inherit"), json(opts))
      : call(member(sdk("Env"), "inherit"));
  }
  if (record["kind"] === "value" && typeof record["value"] === "string") {
    const opts = Object.fromEntries(
      Object.entries(record).filter(([field]) => field !== "kind"),
    );
    return call(member(sdk("Env"), "value"), json(opts));
  }
  const entries = Object.entries(record).map(
    ([key, v]) => [key, optionsExpr(v)] as const,
  );
  return entries.some(([, expr]) => expr.t !== "json")
    ? object(Object.fromEntries(entries))
    : json(value);
}
