/**
 * `scarn connections list | connect <name> | reconnect <name> | add-key <name> | set-key
 * <connector> | overrides | http save|test`: the project's managed MCP connections, signing
 * one in from the terminal through a loopback redirect (see
 * `lib/connections-loopback.ts`), saving a key connection that names project
 * secrets (see `lib/connections-key.ts`), and listing this machine's own keys
 * (see `lib/connections-overrides.ts`).
 */
import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import {
  discoverRepoAgentTools,
  findGitRoot,
  readLocalEnvVars,
  resolveScarnBaseUrl,
} from "@scarn/worker";
import { openBrowser } from "../auth/browser";
import { connectApi } from "../lib/cli-api-client";
import { CliError } from "../lib/cli-error";
import { httpConnectionsCommand } from "./connections-http";
import { withReporter } from "../lib/command-output";
import {
  createConnectionsApi,
  type ConnectionsApi,
  type ManagedConnection,
} from "../lib/connections-api";
import { resolveConnectTarget } from "../lib/connections-custom";
import { addKeyConnection, setKeyConnection } from "../lib/connections-key";
import {
  hasMachineOverrides,
  machineOverrideReport,
  type ProjectConnectorView,
} from "../lib/connections-overrides";
import {
  accountLine,
  runLoopbackSignIn,
  type LoopbackSignInTarget,
} from "../lib/connections-loopback";
import { bindLoopbackCallback } from "../lib/loopback-callback";
import type { BaseReporter } from "../lib/reporter-types";
import {
  NO_PROJECT_MESSAGE,
  pickProjectRef,
  PROJECT_ACTIONS,
  resolveCliProjectRef,
} from "../lib/resolve-project-ref";

type CommonArguments = {
  project: string | undefined;
  baseUrl: string | undefined;
};

type SignInArguments = CommonArguments & {
  name: string;
  yes: boolean;
  browser: boolean;
};

type ConnectArguments = SignInArguments & {
  preset: string | undefined;
  scope: string[] | undefined;
};

type SetKeyArguments = CommonArguments & {
  connector: string;
  method: string | undefined;
  field: string[] | undefined;
  option: string[] | undefined;
  "allow-writes": boolean | undefined;
};

type AddKeyArguments = CommonArguments & {
  name: string;
  url: string;
  header: string[] | undefined;
  field: string[] | undefined;
};

const withCommonOptions = <T>(argv: Argv<T>) =>
  argv
    .option("project", {
      type: "string",
      describe:
        'The project, as owner/slug (defaults to "project" in .scarn/scarn.jsonc)',
    })
    .option("baseUrl", {
      alias: "base-url",
      type: "string",
      describe: "Scarn app base URL",
    });

const withSignInOptions = <T>(argv: Argv<T>) =>
  withCommonOptions(argv)
    .positional("name", {
      type: "string",
      demandOption: true,
      describe: "The connection's name in the project",
    })
    .option("yes", {
      alias: "y",
      type: "boolean",
      default: false,
      describe:
        "Make the connection available to the project without asking (required when not on a TTY)",
    })
    .option("browser", {
      type: "boolean",
      default: true,
      describe:
        "Open the sign-in page in a browser (--no-browser prints the URL instead)",
    });

async function openProject(args: CommonArguments) {
  const baseUrl = resolveScarnBaseUrl(args.baseUrl);
  const ref = await pickProjectRef(args.project);
  if (ref === undefined)
    throw new CliError("no_project_id", NO_PROJECT_MESSAGE);
  const project = await resolveCliProjectRef({
    baseUrl,
    ref,
    action: PROJECT_ACTIONS.connections,
  });
  const { client } = await connectApi(baseUrl);
  return {
    projectId: project.id,
    projectRef: `${project.owner}/${project.slug}`,
    api: createConnectionsApi(client),
  };
}

function statusLine(connection: ManagedConnection): string {
  const serving =
    connection.state === "ready" ||
    connection.state === "ready_with_pending_reconnect";
  return serving && connection.account
    ? accountLine(connection.account, connection.label)
    : connection.state.replaceAll("_", " ");
}

async function findConnection(
  api: ConnectionsApi,
  projectId: string,
  name: string,
): Promise<ManagedConnection> {
  const connection = (await api.list(projectId)).find(
    (candidate) => candidate.name === name,
  );
  if (connection === undefined) {
    throw new CliError(
      "connection_not_found",
      `This project has no connection named "${name}". Run \`scarn connections list\` to see its connections.`,
    );
  }
  return connection;
}

async function connectTarget(
  api: ConnectionsApi,
  projectId: string,
  args: ConnectArguments,
  reporter: BaseReporter,
): Promise<LoopbackSignInTarget | null> {
  const projectRoot = (await findGitRoot(process.cwd())) ?? process.cwd();
  const { servers, skipped } = await discoverRepoAgentTools(projectRoot);
  return resolveConnectTarget({
    api,
    projectId,
    name: args.name,
    preset: args.preset,
    scopes: (args.scope ?? []).flatMap((scope) =>
      scope.split(/\s+/u).filter(Boolean),
    ),
    servers,
    skipped,
    yes: args.yes,
    reporter,
  });
}

async function signIn(
  args: SignInArguments,
  reporter: BaseReporter,
  resolveTarget: (
    api: ConnectionsApi,
    projectId: string,
  ) => Promise<LoopbackSignInTarget | null>,
): Promise<void> {
  const { projectId, projectRef, api } = await openProject(args);
  const target = await resolveTarget(api, projectId);
  if (target === null) return;
  const controller = new AbortController();
  const onInterrupt = () => {
    controller.abort();
  };
  process.once("SIGINT", onInterrupt);
  try {
    await runLoopbackSignIn({
      projectId,
      projectRef,
      target,
      yes: args.yes,
      noBrowser: !args.browser,
      reporter,
      signal: controller.signal,
      ports: { api, bindListener: bindLoopbackCallback, openBrowser },
    });
  } finally {
    process.off("SIGINT", onInterrupt);
  }
}

const listCommand: CommandModule<object, CommonArguments> = {
  command: "list",
  describe: "List the project's managed MCP connections",
  builder: (argv) => withCommonOptions(argv),
  handler: (args: ArgumentsCamelCase<CommonArguments>) =>
    withReporter("connections", async ({ reporter }) => {
      const { projectId, api } = await openProject(args);
      const connections = await api.list(projectId);
      if (connections.length === 0) {
        reporter.info("This project has no managed MCP connections.");
        return;
      }
      for (const connection of connections) {
        process.stdout.write(
          `${connection.name}\t${connection.label}\t${statusLine(connection)}\n`,
        );
      }
    }),
};

const connectCommand: CommandModule<object, ConnectArguments> = {
  command: "connect <name>",
  describe:
    "Sign a managed MCP connection in through your browser: the project's HTTP connection <name> when it was saved with oauth settings, else the remote server named <name> in the project's MCP config, else the service <name>. A config entry without oauth.clientId whose url is a service's uses that service.",
  builder: (argv) =>
    withSignInOptions(argv)
      .option("preset", {
        type: "string",
        describe:
          "The service to connect, ignoring the MCP config (defaults to <name> when it is one)",
      })
      .option("scope", {
        type: "string",
        array: true,
        describe:
          "A scope for a server from the MCP config to ask for, instead of its oauth.scope (repeat for more). Not for services.",
      }),
  handler: (args: ArgumentsCamelCase<ConnectArguments>) =>
    withReporter("connections", ({ reporter }) =>
      signIn(args, reporter, (api, projectId) =>
        connectTarget(api, projectId, args, reporter),
      ),
    ),
};

const reconnectCommand: CommandModule<object, SignInArguments> = {
  command: "reconnect <name>",
  describe: "Sign an existing managed MCP connection in again",
  builder: (argv) => withSignInOptions(argv),
  handler: (args: ArgumentsCamelCase<SignInArguments>) =>
    withReporter("connections", ({ reporter }) =>
      signIn(args, reporter, async (api, projectId) => {
        const connection = await findConnection(api, projectId, args.name);
        return {
          kind: "reconnect",
          connectionId: connection.id,
          suppliedRedirectUri: connection.suppliedClient?.redirectUri ?? null,
        };
      }),
    ),
};

const setKeyCommand: CommandModule<object, SetKeyArguments> = {
  command: "set-key <connector>",
  describe:
    "Connect a service that signs in with a key (such as datadog): each of the method's fields reads a project secret by name. Save the secret first in project settings; the CLI never takes a value. Saving again replaces the key.",
  builder: (argv) =>
    withCommonOptions(argv)
      .positional("connector", {
        type: "string",
        demandOption: true,
        describe: "The service to connect, such as datadog",
      })
      .option("method", {
        type: "string",
        describe:
          "The key method, such as token (defaults to the service's only key method)",
      })
      .option("field", {
        type: "string",
        array: true,
        describe:
          "field=SECRET_NAME: the project secret a field reads (repeat for each field)",
      })
      .option("option", {
        type: "string",
        array: true,
        describe:
          "name=choice for one of the service's options, such as site=datadoghq.eu",
      })
      .option("allow-writes", {
        type: "boolean",
        describe:
          "For a service reached through its HTTP API (such as healthchecks): serve its write operations too. New connections are read-only; --no-allow-writes turns writes off again, and leaving it out keeps the current setting",
      }),
  handler: (args: ArgumentsCamelCase<SetKeyArguments>) =>
    withReporter("connections", async () => {
      const { projectId, api } = await openProject(args);
      const lines = await setKeyConnection(api, {
        projectId,
        connectorId: args.connector,
        method: args.method,
        fields: args.field ?? [],
        options: args.option ?? [],
        readOnly:
          args["allow-writes"] === undefined
            ? undefined
            : !args["allow-writes"],
      });
      process.stdout.write(`${lines.join("\n")}\n`);
    }),
};

const addKeyCommand: CommandModule<object, AddKeyArguments> = {
  command: "add-key <name>",
  describe:
    "Connect an MCP server outside the catalog that signs in with a key: give its URL and header templates whose {field} placeholders each read a project secret by name. Needs the settings:write and secrets:write permissions; the CLI never takes a value. Saving again replaces it.",
  builder: (argv) =>
    withCommonOptions(argv)
      .positional("name", {
        type: "string",
        demandOption: true,
        describe:
          "The connection's name, which steps use in auth: { connection }",
      })
      .option("url", {
        type: "string",
        demandOption: true,
        describe: "The MCP server's full https URL",
      })
      .option("header", {
        type: "string",
        array: true,
        describe:
          "Header=template, such as 'Authorization=Bearer {token}' (repeat for more)",
      })
      .option("field", {
        type: "string",
        array: true,
        describe:
          "field=SECRET_NAME: the project secret a {field} placeholder reads (repeat for each field)",
      }),
  handler: (args: ArgumentsCamelCase<AddKeyArguments>) =>
    withReporter("connections", async () => {
      const { projectId, api } = await openProject(args);
      const lines = await addKeyConnection(api, {
        projectId,
        name: args.name,
        url: args.url,
        headers: args.header ?? [],
        fields: args.field ?? [],
      });
      process.stdout.write(`${lines.join("\n")}\n`);
    }),
};

async function projectConnectorViews(
  args: CommonArguments,
  reporter: BaseReporter,
): Promise<Map<string, ProjectConnectorView> | undefined> {
  try {
    const { projectId, api } = await openProject(args);
    const connectors = await api.listConnectors(projectId);
    return new Map(
      connectors.map((connector) => [
        connector.id,
        {
          connectionChoices: connector.connection?.optionChoices ?? {},
          machineOverrides: connector.machineOverrides,
        },
      ]),
    );
  } catch (error) {
    reporter.warn(
      `Couldn't read the project's connections, so options skip their choices: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

const overridesCommand: CommandModule<object, CommonArguments> = {
  command: "overrides",
  describe:
    "List the services this machine calls directly with keys from its .scarn/.env, skipping the project's connection: the method, the variable names it reads and each option's choice and where it came from. Never prints a key.",
  builder: (argv) => withCommonOptions(argv),
  handler: (args: ArgumentsCamelCase<CommonArguments>) =>
    withReporter("connections", async ({ reporter }) => {
      const projectRoot = (await findGitRoot(process.cwd())) ?? process.cwd();
      const env = await readLocalEnvVars(projectRoot);
      const project = hasMachineOverrides(env)
        ? await projectConnectorViews(args, reporter)
        : undefined;
      process.stdout.write(
        `${machineOverrideReport(env, project).join("\n")}\n`,
      );
    }),
};

/** `scarn connections <command>`: the project's managed MCP connections. */
export const connectionsCommand: CommandModule<object, object> = {
  command: "connections <command>",
  describe: "Manage the project's managed MCP connections",
  builder: (argv: Argv<object>) =>
    argv
      .command(listCommand)
      .command(connectCommand)
      .command(reconnectCommand)
      .command(setKeyCommand)
      .command(addKeyCommand)
      .command(overridesCommand)
      .command(httpConnectionsCommand(openProject))
      .demandCommand(1, "A connections command is required."),
  handler: () => undefined,
};
