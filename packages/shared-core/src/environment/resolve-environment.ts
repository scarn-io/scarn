import { z } from "zod";
import { environmentNameSchema } from "./environment-runtime";
import {
  inlineEnvironmentReadSchema,
  type InlineEnvironmentRead,
} from "./inline-environment";
import {
  BrokenDevcontainerReferenceError,
  EnvironmentInvalidError,
  EnvironmentNotFoundError,
  type EnvironmentError,
  type ResolvedEnvironment,
  type ResolvedEnvironmentRefInput,
} from "./resolved-environment";

const DEVCONTAINER_DISCOVERY_PATHS = [
  ".devcontainer/devcontainer.json",
  "devcontainer.json",
] as const;

export type ResolveEnvironmentDeps = {
  devcontainerExists(path: string): Promise<boolean>;
};

export type EnvironmentDefinition = Omit<ResolvedEnvironment, "runtime"> & {
  runtime?: NonNullable<InlineEnvironmentRead>["runtime"];
};

type NamedEnvironmentContent = Extract<
  ResolvedEnvironmentRefInput,
  { content: unknown }
>["content"];

const namedContentAsInline = ({ runtime, vars }: NamedEnvironmentContent) => ({
  kind: "inline" as const,
  ...(runtime === undefined ? {} : { runtime }),
  ...(vars === undefined ? {} : { envJson: vars }),
});

/**
 * Drops the `connectors` a server older than their removal still sends on
 * an inline environment; nothing turns them on any more.
 */
const withoutLegacyConnectors = (ref: ResolvedEnvironmentRefInput) => {
  if (ref === null || !("connectors" in ref)) return ref;
  return Object.fromEntries(
    Object.entries(ref).filter(([key]) => key !== "connectors"),
  );
};

const namedEnvironmentEnvelopeSchema = z.union([
  z.object({
    name: environmentNameSchema,
    version: z.number().int().positive(),
    content: z.object({}),
  }),
  z.object({ name: environmentNameSchema, notFound: z.literal(true) }),
]);

/**
 * Validates a run's environment without inspecting the checked-out runtime
 * files. A named environment's pinned content goes through the same checks
 * as an inline environment.
 */
export function readEnvironmentDefinition(
  ref: ResolvedEnvironmentRefInput,
): EnvironmentDefinition | EnvironmentError {
  let named: { name: string; label: string } | undefined;
  if (ref?.kind === "named") {
    const envelope = namedEnvironmentEnvelopeSchema.safeParse(ref);
    if (!envelope.success) {
      return new EnvironmentInvalidError(undefined, envelope.error.issues);
    }
    if ("notFound" in envelope.data) {
      return new EnvironmentNotFoundError(envelope.data.name);
    }
    named = {
      name: envelope.data.name,
      label: `environment ${envelope.data.name} v${String(envelope.data.version)}`,
    };
  }
  const parsedRef = inlineEnvironmentReadSchema.safeParse(
    ref?.kind === "named" && "content" in ref
      ? namedContentAsInline(ref.content)
      : withoutLegacyConnectors(ref),
  );
  if (!parsedRef.success) {
    return new EnvironmentInvalidError(
      named?.label,
      named === undefined
        ? parsedRef.error.issues
        : parsedRef.error.issues.map((issue) => ({
            ...issue,
            path: issue.path.map((key) => (key === "envJson" ? "vars" : key)),
          })),
    );
  }
  const reference = parsedRef.data;
  const runtime = reference?.runtime;
  const envVars = reference?.envJson ?? [];

  return {
    source: named ? "named" : (reference?.kind ?? "repo-default"),
    ...(named ? { name: named.name } : {}),
    ...(runtime === undefined ? {} : { runtime }),
    envVars,
  };
}

/** Resolves a run's environment, inspecting runtime files in the checkout. Dependency I/O failures propagate. */
export async function resolveEnvironment(
  deps: ResolveEnvironmentDeps,
  ref: ResolvedEnvironmentRefInput,
): Promise<ResolvedEnvironment | EnvironmentError> {
  const definition = readEnvironmentDefinition(ref);
  if (definition instanceof Error) return definition;
  return resolveEnvironmentDefinition(deps, definition);
}

/** Resolves runtime files only after the caller has selected the code checkout. */
export async function resolveEnvironmentDefinition(
  deps: Pick<ResolveEnvironmentDeps, "devcontainerExists">,
  definition: EnvironmentDefinition,
): Promise<ResolvedEnvironment | EnvironmentError> {
  const { runtime } = definition;
  let resolvedRuntime: ResolvedEnvironment["runtime"];
  if (runtime?.kind === "devcontainer" && runtime.config !== undefined) {
    if (!(await deps.devcontainerExists(runtime.config))) {
      return new BrokenDevcontainerReferenceError(runtime.config);
    }
    resolvedRuntime = { kind: "devcontainer", config: runtime.config };
  } else if (runtime === undefined || runtime.kind === "devcontainer") {
    let discoveredConfig: string | undefined;
    for (const config of DEVCONTAINER_DISCOVERY_PATHS) {
      if (await deps.devcontainerExists(config)) {
        discoveredConfig = config;
        break;
      }
    }
    if (discoveredConfig !== undefined) {
      resolvedRuntime = { kind: "devcontainer", config: discoveredConfig };
    } else if (runtime?.kind === "devcontainer") {
      return new BrokenDevcontainerReferenceError(
        DEVCONTAINER_DISCOVERY_PATHS[0],
        DEVCONTAINER_DISCOVERY_PATHS,
      );
    } else {
      resolvedRuntime = { kind: "managed", id: "bun1" };
    }
  } else {
    resolvedRuntime = runtime;
  }
  return {
    ...definition,
    runtime: resolvedRuntime,
  };
}
