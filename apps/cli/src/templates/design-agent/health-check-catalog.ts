/**
 * The well-known-server health check catalog.
 *
 * A user designing a pipeline with a Playwright or Postgres MCP server gets a
 * connector health check written into their own builder files — without knowing
 * this feature exists, and without being asked. `design-agent-assets.ts`
 * renders this catalog into the composed authoring reference as a generated
 * section, the same way `DEFAULT_PIPELINE_TEMPLATE` is spliced in.
 *
 * A regular (typechecked) module, unlike the default pipeline: this is
 * structured data the render function consumes, not prose the agent copies
 * verbatim, so it needs none of the `.ts.tmpl` / `with { type: "text" }` machinery that
 * exists solely to smuggle raw text past `apps/cli/tsconfig.json`.
 *
 * `packageHint` is a package **name**, never a literal, runnable command.
 * There is no single correct invocation — the shipped Playwright system
 * template pins an exact version and a base-image-specific
 * `--executable-path`, and the repo already holds divergent real invocations
 * elsewhere (its own OpenCode config, that system template). A literal here
 * would add a fifth and would rot the moment it stopped matching whichever
 * base image a step actually runs in. `caveats` is where the
 * environment-specific parts that a literal would hide actually live.
 *
 * Growing this catalog beyond these two entries, and hosting it in the SDK
 * for reuse by other consumers, are both out of scope — see scarn-platform
 * issue #122. This stays local to the designer templates with one consumer.
 */
export type HealthCheckCatalogEntry = {
  /** Stable identifier; also the example step's filename stem. */
  readonly id: string;
  /** Human label used as the rendered example's heading. */
  readonly label: string;
  /**
   * The package to launch — a hint, not a literal command. See `caveats` for
   * what varies by execution environment.
   */
  readonly packageHint: string;
  /**
   * The server's conventional name in the repository's MCP config: the
   * rendered example's `Mcp.ref` name and the step's `connectors` key. The
   * example is an `Mcp.ref`; `caveats` says how to write the server as
   * `Mcp.local` when the repository does not define it.
   */
  readonly ref: string;
  /**
   * The rendered example's connector `id`. Not a catalog connector id, which
   * a project connector can't use.
   */
  readonly connectorId: string;
  /** The rendered example's connector `label`. */
  readonly connectorLabel: string;
  /** The rendered example's connector `description`. */
  readonly connectorDescription: string;
  /** The key of the check in the rendered `defineConnector` `healthChecks` record. */
  readonly checkName: string;
  /** Bare tool name (unqualified; the `connectors` key supplies the qualifier at runtime). */
  readonly tool: string;
  /** Arguments for the safe-by-construction call this entry proves works. */
  readonly args: Record<string, unknown>;
  /** Prose caveats: the environment-specific parts a literal command would hide. */
  readonly caveats: string;
};

/**
 * The same two servers the runtime's hardcoded health check registry used to
 * cover before it was deleted (#121) — its entries moved here. Both are safe
 * by construction: one navigates to a blank page, the other lists schema
 * names — neither touches user data or state.
 */
export const HEALTH_CHECK_CATALOG: readonly HealthCheckCatalogEntry[] = [
  {
    id: "playwright",
    label: "Playwright (browser automation)",
    packageHint: "@playwright/mcp",
    ref: "playwright",
    connectorId: "browser",
    connectorLabel: "Browser",
    connectorDescription: "Drive a headless browser against the app.",
    checkName: "navigate",
    tool: "browser_navigate",
    args: { url: "about:blank" },
    caveats:
      "Needs a Chromium binary reachable inside the execution environment. " +
      "The shipped Playwright system template pins an exact version and " +
      "passes `--executable-path` for its own base image — copy neither " +
      "verbatim; the server's definition must match both to whatever image " +
      "this step actually runs in, and add `--headless` for a `workspace` " +
      "step with no display. If the repository does not define the server, " +
      "write it with `Mcp.local` and a command the user confirms " +
      "for that environment, keeping the same check.",
  },
  {
    id: "postgres",
    label: "Postgres (read-only database access)",
    packageHint: "postgres-mcp",
    ref: "postgres",
    connectorId: "postgres",
    connectorLabel: "Postgres",
    connectorDescription: "Query the application database read-only.",
    checkName: "listSchemas",
    tool: "list_schemas",
    args: {},
    caveats:
      "Launched with `uvx`, not `npx` — it is a Python package. The " +
      "server's definition must read its connection string from the " +
      "environment as `{env:VAR}`; that variable is then required " +
      "automatically. If the repository does not define the server, write " +
      "it with `Mcp.local` and the connection string in `environment` as " +
      '`Env.secret("VAR")`, keeping the same check. Never inline a ' +
      "connection string as a health check argument or write it into the " +
      "command.",
  },
];
