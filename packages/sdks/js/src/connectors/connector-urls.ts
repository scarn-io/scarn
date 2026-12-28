/**
 * A connector's `{name}` templates and the URLs its `mcp-remote` backend (or
 * `http-api` backend's base URL) resolves to under its option choices.
 */
import type { ConnectorBackend } from "./backend";
import type { Connector } from "./define-connector";

type UrlSource = { readonly backend?: ConnectorBackend | undefined };

const TEMPLATE_NAME_PATTERN = /\{([^{}]*)\}/gu;

/** The `{name}` placeholders in a template, in order. */
export function connectorTemplateNames(template: string): string[] {
  return [...template.matchAll(TEMPLATE_NAME_PATTERN)].map(
    (match) => match[1] ?? "",
  );
}

/** `template` with each `{name}` replaced from `values`; throws on a missing one. */
export function fillConnectorTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(TEMPLATE_NAME_PATTERN, (_, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`template "${template}" needs a value for {${name}}`);
    }
    return value;
  });
}

/** The default choice of each option. */
export function defaultConnectorChoices(
  connector: Pick<Connector, "options">,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(connector.options).map(([name, option]) => [
      name,
      option.default,
    ]),
  );
}

/**
 * The URL template of an `mcp-remote` backend, an `http-api` backend's
 * `baseUrl`, or `undefined` for any other connector.
 */
export function connectorUrlTemplate(connector: UrlSource): string | undefined {
  const backend = connector.backend;
  switch (backend?.type) {
    case "mcp-remote":
      return backend.url;
    case "http-api":
      return backend.baseUrl;
    default:
      return undefined;
  }
}

/**
 * The remote MCP URL, or an http API's base URL, for `choices` (each
 * missing option takes its default), or `undefined` for a connector without
 * either. Throws on a choice the option doesn't list.
 */
export function resolveConnectorUrl(
  connector: Pick<Connector, "id" | "options"> & UrlSource,
  choices: Readonly<Record<string, string>> = {},
): string | undefined {
  const template = connectorUrlTemplate(connector);
  if (template === undefined) return undefined;
  const values = defaultConnectorChoices(connector);
  for (const [name, choice] of Object.entries(choices)) {
    const option = connector.options[name];
    if (option === undefined) {
      throw new Error(`connector "${connector.id}" has no option "${name}"`);
    }
    if (!Object.hasOwn(option.choices, choice)) {
      throw new Error(
        `connector "${connector.id}" option "${name}" has no choice "${choice}"`,
      );
    }
    values[name] = choice;
  }
  return fillConnectorTemplate(template, values);
}

/**
 * Every URL the remote MCP server (or an http API's base URL) can resolve
 * to, one per combination of the options it uses.
 */
export function connectorServerUrls(
  connector: Pick<Connector, "options"> & UrlSource,
): string[] {
  const template = connectorUrlTemplate(connector);
  if (template === undefined) return [];
  let combinations: Record<string, string>[] = [{}];
  for (const name of new Set(connectorTemplateNames(template))) {
    const choices = Object.keys(connector.options[name]?.choices ?? {});
    combinations = combinations.flatMap((values) =>
      choices.map((choice) => ({ ...values, [name]: choice })),
    );
  }
  return combinations.map((values) => fillConnectorTemplate(template, values));
}
