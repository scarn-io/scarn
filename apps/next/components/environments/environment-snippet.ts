/**
 * The `defineEnvironment` source for an environment's stored content, shown in
 * the drawer's Code tab. It mirrors the SDK's own setup renderer
 * (`runtimeExpr` / `envEntry` in `@scarn/sdk`'s render module, which the
 * package doesn't export), so the snippet compiles back to the same content.
 */

import type { EnvironmentOverviewContract } from "@scarn/core/pipeline-definitions/environment/contracts/environment-contracts";

type EnvironmentContent = EnvironmentOverviewContract["content"];
type EnvironmentRuntime = NonNullable<EnvironmentContent["runtime"]>;
type EnvironmentVar = NonNullable<EnvironmentContent["vars"]>[number];

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** The SDK's `isSecretLookingEnvName`: a static value on such a name needs `unsafeAllowStatic`. */
const SECRET_LOOKING_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE/i;

const propertyKey = (key: string) =>
  IDENTIFIER.test(key) ? key : JSON.stringify(key);

type LiteralValue = string | boolean;

function objectLiteral(entries: Record<string, LiteralValue | undefined>) {
  const parts = Object.entries(entries)
    .filter((entry): entry is [string, LiteralValue] => entry[1] !== undefined)
    .map(([key, value]) => `${propertyKey(key)}: ${JSON.stringify(value)}`);
  return parts.length === 0 ? "" : `{ ${parts.join(", ")} }`;
}

/** `review-tools` → `reviewTools`; a leading digit gets an `env` prefix. */
export function environmentExportName(name: string): string {
  const camel = name.replace(/-+([a-z0-9])/g, (_, c: string) =>
    c.toUpperCase(),
  );
  const cleaned = camel.replace(/[^\w$]/g, "");
  return IDENTIFIER.test(cleaned) ? cleaned : `env${cleaned}`;
}

export function runtimeSnippet(runtime: EnvironmentRuntime): string {
  switch (runtime.kind) {
    case "image":
      return `Runtime.image(${JSON.stringify(runtime.ref)})`;
    case "managed":
      return IDENTIFIER.test(runtime.id)
        ? `Runtime.managed.${runtime.id}()`
        : `Runtime.managed[${JSON.stringify(runtime.id)}]()`;
    case "devcontainer":
      return runtime.config === undefined
        ? "Runtime.devcontainer()"
        : `Runtime.devcontainer(${objectLiteral({ config: runtime.config })})`;
    case "host":
      return "Runtime.host()";
  }
}

export function varSnippet(entry: EnvironmentVar): string {
  const applies = entry.applies === "agent" ? undefined : entry.applies;
  switch (entry.source) {
    case "value": {
      const unsafeAllowStatic =
        !entry.secret && SECRET_LOOKING_NAME.test(entry.name);
      if (!entry.secret && !unsafeAllowStatic && applies === undefined) {
        return JSON.stringify(entry.value);
      }
      return `Env.value(${objectLiteral({
        value: entry.value,
        secret: entry.secret ? true : undefined,
        unsafeAllowStatic: unsafeAllowStatic ? true : undefined,
        applies,
      })})`;
    }
    case "inherit":
      return `Env.inherit(${objectLiteral({
        from: entry.from === entry.name ? undefined : entry.from,
        secret: entry.secret ? true : undefined,
        optional: entry.optional ? true : undefined,
        default: entry.default,
        applies,
      })})`;
    case "secret": {
      const opts = objectLiteral({ applies });
      return `Env.secret(${JSON.stringify(entry.secretName)}${opts ? `, ${opts}` : ""})`;
    }
  }
}

/** The `defineEnvironment` call, with its import, that pushes `content` as `name`. */
export function environmentSnippet({
  name,
  content,
}: {
  name: string;
  content: EnvironmentContent;
}): string {
  const vars = content.vars ?? [];
  const usesEnv = vars.some((entry) => varSnippet(entry).startsWith("Env."));
  const imports = [
    "defineEnvironment",
    ...(usesEnv ? ["Env"] : []),
    ...(content.runtime ? ["Runtime"] : []),
  ];

  const body = [
    `  name: ${JSON.stringify(name)},`,
    content.description === undefined
      ? null
      : `  description: ${JSON.stringify(content.description)},`,
    content.runtime ? `  runtime: ${runtimeSnippet(content.runtime)},` : null,
    vars.length > 0
      ? [
          "  vars: {",
          ...vars.map(
            (entry) => `    ${propertyKey(entry.name)}: ${varSnippet(entry)},`,
          ),
          "  },",
        ].join("\n")
      : null,
  ].filter((line) => line !== null);

  return [
    `import { ${imports.join(", ")} } from "@scarn/sdk/definitions/environments";`,
    "",
    `export const ${environmentExportName(name)} = defineEnvironment({`,
    ...body,
    "});",
  ].join("\n");
}
