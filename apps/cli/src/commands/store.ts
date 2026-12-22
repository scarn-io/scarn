import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import type { createScarnClient } from "@scarn/sdk/client";
import { CliError } from "../lib/cli-error";
import { withReporter } from "../lib/command-output";
import {
  connectProject,
  withProjectOptions,
  type ProjectArguments,
} from "../lib/connect-project";
import { nextHint, writeJson, writeText } from "../lib/output";
import { realBodySources, type BodySources } from "../lib/read-body";
import { PROJECT_ACTIONS } from "../lib/resolve-project-ref";
import { unwrap, wholeNumber } from "../lib/store-api";
import {
  meansStdin,
  parseJson,
  parseWritesDocument,
  readJsonSource,
} from "../lib/store-input";
import {
  formatStoreBytes,
  formatStoreEntries,
  formatStoreNamespaces,
  formatStoreSummary,
  formatStoreUsage,
  formatStoreValue,
  type StoreEntryView,
} from "../lib/store-format";

/**
 * `scarn store`: read and write the project's key–value store. Values are
 * JSON; `set` and `apply` read theirs from an argument, a file or stdin.
 * Every verb prints text by default and the API body with `--json`.
 */

const MAX_PAGE_SIZE = 100;

type StoreClient = ReturnType<typeof createScarnClient>["projectStore"];

/** What the verbs reach the API and stdin through; tests pass fakes. */
export interface StoreDependencies {
  connect(
    args: ProjectArguments,
  ): Promise<{ store: StoreClient; projectId: string }>;
  input: BodySources;
}

const realDependencies: StoreDependencies = {
  async connect(args) {
    const api = await connectProject(args, PROJECT_ACTIONS.store);
    return { store: api.client.projectStore, projectId: api.projectId };
  },
  input: realBodySources,
};

const entryRef = (namespace: string, key: string) => `${namespace}/${key}`;

interface StoreArguments extends ProjectArguments {
  json: boolean;
}

const withStoreOptions = <T>(argv: Argv<T>) =>
  withProjectOptions(argv).option("json", {
    type: "boolean",
    default: false,
    describe: "Print the API response as a single JSON document",
  });

const withNamespace = <T>(argv: Argv<T>) =>
  argv.positional("namespace", {
    describe: "The namespace: 1–100 characters of a-z, 0-9, . _ : or -",
    type: "string",
    demandOption: true,
  });

const withEntryPositionals = <T>(argv: Argv<T>) =>
  withNamespace(argv).positional("key", {
    describe: "The key: 1–200 characters of printable text; may contain /",
    type: "string",
    demandOption: true,
  });

const withIfVersion = <T>(argv: Argv<T>) =>
  argv.option("ifVersion", {
    alias: "if-version",
    type: "number",
    describe:
      "Write only if the entry is at this version; 0 means only if the key doesn't exist",
  });

async function readUsage(store: StoreClient, projectId: string) {
  return unwrap(
    "read the store's usage",
    await store.getProjectStoreUsage({ path: { projectId } }),
  );
}

// list

interface ListArguments extends StoreArguments {
  namespace: string | undefined;
  prefix: string | undefined;
  after: string | undefined;
  limit: number | undefined;
  all: boolean;
}

async function listEntries(
  store: StoreClient,
  projectId: string,
  args: ListArguments & { namespace: string },
): Promise<{ items: StoreEntryView[]; nextAfter: string | null }> {
  const limit = wholeNumber("limit", args.limit, 1);
  if (limit !== undefined && limit > MAX_PAGE_SIZE) {
    throw new CliError(
      "invalid_usage",
      `--limit can be at most ${String(MAX_PAGE_SIZE)}.`,
    );
  }
  const items: StoreEntryView[] = [];
  let after = args.after;
  for (;;) {
    const page = unwrap(
      `list ${args.namespace}`,
      await store.listProjectStoreEntries({
        path: { projectId },
        query: {
          namespace: args.namespace,
          prefix: args.prefix,
          after,
          limit,
        },
      }),
    );
    items.push(...page.items);
    if (!args.all || page.nextAfter === null) {
      return { items, nextAfter: page.nextAfter };
    }
    after = page.nextAfter;
  }
}

const listCommand = (
  deps: StoreDependencies,
): CommandModule<object, ListArguments> => ({
  command: "list [namespace]",
  describe:
    "List the store's namespaces, or one namespace's entries, then its usage",
  builder: (argv: Argv<object>) =>
    withStoreOptions(argv)
      .positional("namespace", {
        describe: "The namespace whose entries to list; omit for namespaces",
        type: "string",
      })
      .option("prefix", {
        type: "string",
        describe: "Only keys starting with this",
      })
      .option("after", {
        type: "string",
        describe: "Start after this key (a previous page's last key)",
      })
      .option("limit", {
        type: "number",
        describe: `Entries per page, 1–${String(MAX_PAGE_SIZE)} (default ${String(MAX_PAGE_SIZE)})`,
      })
      .option("all", {
        type: "boolean",
        default: false,
        describe: "Follow every page instead of stopping after one",
      }),
  handler: (args: ArgumentsCamelCase<ListArguments>) =>
    withReporter("store-list", async () => {
      const { namespace } = args;
      if (namespace === undefined) {
        const pagingFlag = [
          ["--prefix", args.prefix],
          ["--after", args.after],
          ["--limit", args.limit],
        ].find(([, value]) => value !== undefined)?.[0];
        if (pagingFlag !== undefined || args.all) {
          throw new CliError(
            "invalid_usage",
            `${String(pagingFlag ?? "--all")} needs a namespace.`,
          );
        }
      }
      const { store, projectId } = await deps.connect(args);
      if (namespace === undefined) {
        const namespaces = unwrap(
          "list the store's namespaces",
          await store.listProjectStoreNamespaces({ path: { projectId } }),
        );
        if (args.json) {
          writeJson(namespaces);
          return;
        }
        const usage = await readUsage(store, projectId);
        writeText([
          ...formatStoreNamespaces(namespaces),
          "",
          formatStoreSummary(usage),
        ]);
        return;
      }
      const page = await listEntries(store, projectId, { ...args, namespace });
      if (args.json) {
        writeJson(page);
        return;
      }
      const usage = await readUsage(store, projectId);
      const lines = formatStoreEntries(namespace, page.items);
      if (page.nextAfter !== null) {
        const prefix =
          args.prefix === undefined
            ? ""
            : ` --prefix ${JSON.stringify(args.prefix)}`;
        lines.push(
          nextHint(
            `scarn store list ${namespace}${prefix} --after ${JSON.stringify(page.nextAfter)}`,
          ),
        );
      }
      writeText([...lines, "", formatStoreSummary(usage)]);
    }),
});

// get

interface EntryArguments extends StoreArguments {
  namespace: string;
  key: string;
}

const getCommand = (
  deps: StoreDependencies,
): CommandModule<object, EntryArguments> => ({
  command: "get <namespace> <key>",
  describe: "Print an entry's value as JSON; --json prints the whole entry",
  builder: (argv: Argv<object>) => withEntryPositionals(withStoreOptions(argv)),
  handler: (args: ArgumentsCamelCase<EntryArguments>) =>
    withReporter("store-get", async () => {
      const { store, projectId } = await deps.connect(args);
      const entry = unwrap(
        `get ${entryRef(args.namespace, args.key)}`,
        await store.getProjectStoreEntry({
          path: { projectId, namespace: args.namespace, key: args.key },
        }),
      );
      if (args.json) writeJson(entry);
      else writeText(formatStoreValue(entry));
    }),
});

// set

interface SetArguments extends EntryArguments {
  value: string | undefined;
  ifVersion: number | undefined;
  ttl: number | undefined;
}

const setCommand = (
  deps: StoreDependencies,
): CommandModule<object, SetArguments> => ({
  command: "set <namespace> <key> [value]",
  describe:
    "Set an entry to a JSON value, given as an argument or on stdin when omitted or -",
  builder: (argv: Argv<object>) =>
    withIfVersion(withEntryPositionals(withStoreOptions(argv)))
      .positional("value", {
        describe: "The value as JSON, e.g. '{\"a\":1}' or '\"text\"'",
        type: "string",
      })
      .option("ttl", {
        type: "number",
        describe: "Expire the entry after this many seconds (60–7776000)",
      }),
  handler: (args: ArgumentsCamelCase<SetArguments>) =>
    withReporter("store-set", async () => {
      const ifVersion = wholeNumber("if-version", args.ifVersion, 0);
      const ttlSeconds = wholeNumber("ttl", args.ttl, 1);
      const value = !meansStdin(args.value)
        ? parseJson(args.value, "The value")
        : parseJson(await deps.input.readStdin(), "stdin");
      const { store, projectId } = await deps.connect(args);
      const ref = entryRef(args.namespace, args.key);
      const entry = unwrap(
        `set ${ref}`,
        await store.setProjectStoreEntry({
          path: { projectId, namespace: args.namespace, key: args.key },
          body: { value, ifVersion, ttlSeconds },
        }),
      );
      if (args.json) {
        writeJson(entry);
        return;
      }
      const expiry =
        entry.expiresAt === null ? "" : `, expires ${entry.expiresAt}`;
      writeText(
        `Set ${ref} (version ${String(entry.version)}, ${formatStoreBytes(entry.sizeBytes)}${expiry}).`,
      );
    }),
});

// rm

interface RmArguments extends EntryArguments {
  ifVersion: number | undefined;
}

const rmCommand = (
  deps: StoreDependencies,
): CommandModule<object, RmArguments> => ({
  command: "rm <namespace> <key>",
  describe: "Delete an entry; deleting a missing key succeeds",
  builder: (argv: Argv<object>) =>
    withIfVersion(withEntryPositionals(withStoreOptions(argv))),
  handler: (args: ArgumentsCamelCase<RmArguments>) =>
    withReporter("store-rm", async () => {
      const ifVersion = wholeNumber("if-version", args.ifVersion, 0);
      const { store, projectId } = await deps.connect(args);
      const ref = entryRef(args.namespace, args.key);
      const applied = unwrap(
        `delete ${ref}`,
        await store.deleteProjectStoreEntry({
          path: { projectId, namespace: args.namespace, key: args.key },
          query: { ifVersion },
        }),
      );
      if (args.json) writeJson(applied);
      else
        writeText(
          applied.delta.entries < 0
            ? `Deleted ${ref}.`
            : `${ref} did not exist; nothing deleted.`,
        );
    }),
});

// apply

interface ApplyArguments extends StoreArguments {
  namespace: string;
  file: string | undefined;
}

function formatDelta(delta: { entries: number; bytes: number }): string {
  const sign = (count: number) => (count < 0 ? "-" : "+");
  return `${sign(delta.entries)}${String(Math.abs(delta.entries))} entries, ${sign(delta.bytes)}${formatStoreBytes(Math.abs(delta.bytes))}`;
}

const applyCommand = (
  deps: StoreDependencies,
): CommandModule<object, ApplyArguments> => ({
  command: "apply <namespace> [file]",
  describe:
    "Apply a { set, delete } JSON document to a namespace, all or nothing; reads stdin when the file is omitted or -",
  builder: (argv: Argv<object>) =>
    withNamespace(withStoreOptions(argv)).positional("file", {
      describe: "The JSON document's path, or - for stdin",
      type: "string",
    }),
  handler: (args: ArgumentsCamelCase<ApplyArguments>) =>
    withReporter("store-apply", async () => {
      const { text, from } = await readJsonSource(args.file, deps.input);
      const document = parseWritesDocument(text, from);
      const { store, projectId } = await deps.connect(args);
      const applied = unwrap(
        `apply writes to ${args.namespace}`,
        await store.applyProjectStoreWrites({
          path: { projectId, namespace: args.namespace },
          body: document,
        }),
      );
      if (args.json) {
        writeJson(applied);
        return;
      }
      const keys = (list: readonly string[]) =>
        list.length === 0 ? "" : ` (${list.join(", ")})`;
      const written = applied.written.map((entry) => entry.key);
      writeText(
        `Applied to ${args.namespace}: set ${String(written.length)}${keys(written)}, deleted ${String(applied.deleted.length)}${keys(applied.deleted)} · ${formatDelta(applied.delta)}.`,
      );
    }),
});

// usage

const usageCommand = (
  deps: StoreDependencies,
): CommandModule<object, StoreArguments> => ({
  command: "usage",
  describe: "Show the store's entries and bytes against the plan's limits",
  builder: (argv: Argv<object>) => withStoreOptions(argv),
  handler: (args: ArgumentsCamelCase<StoreArguments>) =>
    withReporter("store-usage", async () => {
      const { store, projectId } = await deps.connect(args);
      const usage = await readUsage(store, projectId);
      if (args.json) writeJson(usage);
      else writeText(formatStoreUsage(usage));
    }),
});

// parent

/** Builds `scarn store` over `deps`; tests pass fake dependencies. */
export function createStoreCommand(
  deps: StoreDependencies = realDependencies,
): CommandModule<object, object> {
  return {
    command: "store <command>",
    describe: "Read and write the project's key–value store",
    builder: (argv) =>
      argv
        .command(listCommand(deps))
        .command(getCommand(deps))
        .command(setCommand(deps))
        .command(rmCommand(deps))
        .command(applyCommand(deps))
        .command(usageCommand(deps))
        .demandCommand(1, "A store command is required."),
    handler: () => undefined,
  };
}

export const storeCommand = createStoreCommand();
