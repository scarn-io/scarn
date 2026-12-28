/**
 * Renders the `.ts` module that sets up a custom setup in a project: its
 * steps in full (`defineStep` with `defineConnector` connectors, MCP tool
 * steps via `connector.tools.<tool>.step()`,
 * and package code steps as their `@scarn/sdk` factory call), and its
 * pipeline and automation as `pipelineFromDocument` / `automationFromDocument`
 * over the stored documents (there is no compiler from a document back to
 * `definePipeline` code).
 *
 * Lossless or throw: each step is built from the same code tree twice, once
 * printed and once evaluated in-process with the real SDK functions, and the
 * evaluated step must give back the stored upsert body exactly. Anything the
 * renderer can't express (a step whose code lives in the repo, named
 * concurrency groups, a prompt the grants' sections don't end) throws a
 * `RenderError`.
 */
import { isDeepStrictEqual } from "node:util";
import type { AutomationDocument } from "../contracts/automation-document";
import type { PipelineDocument } from "../contracts/pipeline-document";
import type { StepDefinitionSpec } from "../definitions/steps/define-step";
import {
  stepSpecToUpsertBody,
  type StepSpecUpsertBody,
} from "../definitions/steps/step-spec-body";
import { stepPackageFactory } from "../library/package-factory";
import {
  array,
  call,
  collectImports,
  evaluate,
  json,
  local,
  object,
  print,
  type Expr,
} from "./code-ir";
import { fail, MODULES, sdk, type BodyView } from "./custom-setup-model";
import { packageEntrypointOf, stepExpr } from "./custom-setup-steps";
import {
  exportNameOf,
  RenderError,
  type RenderedFile,
} from "./render-library-setup";

export type CustomSetupRenderInput = {
  readonly baseKey: string;
  /** The steps, as `stepSpecToUpsertBody` gives them (raw env and repo). */
  readonly steps: readonly StepSpecUpsertBody[];
  readonly pipeline: PipelineDocument | null;
  readonly automation: AutomationDocument | null;
};

// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
function plain(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** Builds the step from `expr` in-process and throws unless it gives `body` back. */
function checkStep(body: BodyView, expr: Expr): unknown {
  let handle: unknown;
  try {
    handle = evaluate(expr, {
      resolve: (module, name) => {
        const value = MODULES[module]?.[name];
        if (value === undefined)
          throw new Error(`${module} has no export "${name}"`);
        return value;
      },
      locals: new Map(),
    });
  } catch (error) {
    fail(
      body.key,
      `the rendered code doesn't build: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const rendered = stepSpecToUpsertBody(
    handle as StepDefinitionSpec,
  ) as unknown as Record<string, unknown>;
  const expected = body as unknown as Record<string, unknown>;
  const fields = [
    ...new Set([...Object.keys(rendered), ...Object.keys(expected)]),
  ];
  const differing = fields.filter((field) => {
    if (field === "entrypointJson" && body.kind === "code") return false;
    return !isDeepStrictEqual(plain(rendered[field]), plain(expected[field]));
  });
  if (body.kind === "code") {
    const entrypoint = packageEntrypointOf(body);
    const factory = stepPackageFactory(handle);
    if (
      factory === undefined ||
      !isDeepStrictEqual(plain(factory), {
        package: entrypoint.package,
        module: entrypoint.module,
        factory: entrypoint.factory,
        options: plain(entrypoint.options),
      })
    ) {
      differing.push("entrypointJson");
    }
  }
  if (differing.length > 0) {
    fail(
      body.key,
      `the rendered code wouldn't reproduce the stored step (differs in ${differing.join(", ")}).`,
    );
  }
  return handle;
}

/** The step keys a document's nodes use. */
// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
function stepKeysIn(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) stepKeysIn(item, into);
  } else if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (record["kind"] === "step" && typeof record["step"] === "string") {
      into.add(record["step"]);
    }
    for (const child of Object.values(record)) stepKeysIn(child, into);
  }
  return into;
}

function importLines(exprs: readonly Expr[]): string[] {
  const imports = new Map<string, Set<string>>();
  for (const expr of exprs) collectImports(expr, imports);
  return [...imports.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([module, names]) =>
        `import { ${[...names].sort((a, b) => a.localeCompare(b)).join(", ")} } from "${module}";`,
    );
}

export function renderCustomSetup(input: CustomSetupRenderInput): {
  files: RenderedFile[];
} {
  const { baseKey } = input;
  const steps = input.steps.map((step) => {
    const body = step as unknown as BodyView;
    const expr = stepExpr(body);
    checkStep(body, expr);
    return { key: body.key, name: exportNameOf(body.key), expr };
  });

  const documents: { name: "pipeline" | "automation"; expr: Expr }[] = [];
  if (input.pipeline !== null) {
    const used = stepKeysIn(input.pipeline);
    const local_ = steps.filter((step) => used.has(step.key));
    documents.push({
      name: "pipeline",
      expr: call(
        sdk("pipelineFromDocument"),
        json(input.pipeline),
        ...(local_.length > 0
          ? [object({ steps: array(local_.map((step) => local(step.name))) })]
          : []),
      ),
    });
  }
  if (input.automation !== null) {
    documents.push({
      name: "automation",
      expr: call(sdk("automationFromDocument"), json(input.automation)),
    });
  }

  const allExprs = [
    ...steps.map((step) => step.expr),
    ...documents.map((d) => d.expr),
  ];
  const imported = new Set(
    [...collectImports(array(allExprs)).values()].flatMap((names) => [
      ...names,
    ]),
  );
  const taken = new Set<string>(["pipeline", "automation", ...imported]);
  for (const step of steps) {
    if (taken.has(step.name)) {
      throw new RenderError(
        `Custom setup "${baseKey}": step "${step.key}" would be exported as "${step.name}", a name already in use.`,
      );
    }
    taken.add(step.name);
  }

  const defaultDocument = documents[0]?.name;
  const contents = [
    `// The ${JSON.stringify(baseKey)} setup, rendered from its stored versions.`,
    ...importLines(allExprs),
    "",
    ...steps.flatMap((step) => [
      `export const ${step.name} = ${print(step.expr)};`,
      "",
    ]),
    ...documents.flatMap((document) => [
      `export const ${document.name} = ${print(document.expr)};`,
      "",
    ]),
    ...(defaultDocument === undefined
      ? []
      : [`export default ${defaultDocument};`, ""]),
  ].join("\n");
  return { files: [{ path: `${baseKey}.ts`, contents }] };
}
