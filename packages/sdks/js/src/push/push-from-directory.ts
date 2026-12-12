import type { FetchLike } from "../auth";
import {
  AutomationsApiError,
  createAutomationsClient,
} from "../definitions/automations";
import {
  createPipelineDefinitionsClient,
  PipelineDefinitionsApiError,
} from "../definitions/pipelines";
import {
  createEnvironmentsClient,
  EnvironmentsApiError,
  type EnvironmentsClient,
} from "../definitions/environments/environments-client";
import {
  ConcurrencyGroupsApiError,
  createConcurrencyGroupsClient,
  type ConcurrencyGroupsClient,
} from "../definitions/concurrency-groups/concurrency-groups-client";
import { createStepDefinitionsClient } from "../definitions/steps";
import type { StepDefinitionSpec } from "../definitions/steps";
import { assertValidDefinitionSpecs } from "../definitions/validation";
import { z } from "zod";
import {
  collectDefinitionsFromDirectory,
  type CollectedConcurrencyGroup,
  type CollectedEnvironment,
} from "./collect-definitions";
import {
  collectBuiltDocuments,
  type PipelineDocumentFile,
} from "./collect-pipeline-documents";
import { pushedMcpServers, type PushedMcpServer } from "./pushed-mcp-servers";
import { pushGitBody, readGitInfo, type PushGitInfo } from "./read-git-info";
import { logTakeover } from "./log-takeover";

export interface PushFromDirectoryOptions {
  baseUrl: string;
  projectId: string;
  /**
   * Authenticates every request, e.g. the `fetch` from `loadPushDefaults` or
   * one from `createAuthenticatedFetch`.
   */
  fetch: FetchLike;
  /** Override the logger; defaults to console.log. */
  log?: (message: string) => void;
  /**
   * The git commit and branch to record on every version the push creates.
   * Defaults to what `git` reads in `dir`; pass `{}` to send none.
   */
  git?: PushGitInfo | undefined;
}

export interface PushFromDirectoryResult {
  /** Names of the environments that got a new version. */
  publishedEnvironments: string[];
  /** Names of the environments whose content matched their latest version. */
  unchangedEnvironments: string[];
  /** Keys of the named concurrency groups that were created or changed. */
  publishedConcurrencyGroups: string[];
  /** Keys of the named concurrency groups whose settings already matched. */
  unchangedConcurrencyGroups: string[];
  pushedSteps: number;
  /** Keys of the pipelines that got a new active version. */
  publishedPipelines: string[];
  /** Keys of the pipelines whose document matched their latest version. */
  unchangedPipelines: string[];
  /** Keys of the automations that got a new version. */
  publishedAutomations: string[];
  /** Keys of the automations whose document matched their latest version. */
  unchangedAutomations: string[];
  /** What the server warned about the automations it accepted, one line each. */
  automationWarnings: string[];
  /** Every enabled `ref` and `remote` MCP server of the pushed steps. */
  mcpServers: PushedMcpServer[];
}

type PushGitBody = ReturnType<typeof pushGitBody>;
type PipelinesClient = ReturnType<typeof createPipelineDefinitionsClient>;
type AutomationsClient = ReturnType<typeof createAutomationsClient>;

const latestVersionSchema = z.object({ version: z.number() });

/**
 * Pushes a pipeline-builder directory to the server, in four passes:
 *
 * 0. Publishes every environment collected from the `.ts`/`.js` files: each
 *    exported `defineEnvironment` handle and each handle a collected step
 *    uses. Content matching the latest version publishes nothing. Then
 *    upserts every named concurrency group collected the same way, skipping
 *    groups whose settings already match the server's.
 * 1. Upserts every step exported from the `.ts`/`.js` files (except the push
 *    script itself) and every local step their pipelines use. A step naming an environment by string that isn't
 *    collected must already exist on the server; that's checked with one
 *    list call before anything is uploaded.
 * 2. Publishes every built pipeline document (`<key>.json`, from
 *    `scarn pipelines build`), creating the pipeline when its key is new.
 *    The server pins each document to the steps just pushed; a document
 *    identical to its latest version publishes nothing.
 * 3. Publishes every built automation document (`<key>.json` with
 *    `kind: "automation"`). Work-item automations go first, since a project
 *    automation's `attach` targets must already exist. A new automation starts
 *    disabled; deleting a source file unpublishes nothing.
 *
 * Collection (`collectDefinitionsFromDirectory`, `collectBuiltDocuments`)
 * and step validation (`validateDefinitionSpecs`) are offline and run before
 * the first mutating request, so an invalid batch fails without half-pushing.
 *
 * Designed to run on the user's native runtime (bun, node-with-tsx, deno),
 * NOT inside a `bun --compile`'d binary — that runtime can't resolve scoped
 * package `exports` field remappings from external user files.
 */
export async function pushFromDirectory(
  dir: string,
  opts: PushFromDirectoryOptions,
): Promise<PushFromDirectoryResult> {
  const log =
    opts.log ??
    ((msg: string) => {
      console.warn(msg);
    });
  const clientOptions = { fetch: opts.fetch };
  const git = pushGitBody(opts.git ?? readGitInfo(dir));

  const { steps, environments, concurrencyGroups } =
    await collectDefinitionsFromDirectory(dir);
  const built = collectBuiltDocuments(dir);
  const documents = built.filter((file) => file.kind === "pipeline");
  const automations = built
    .filter((file) => file.kind === "automation")
    .sort(
      (a, b) =>
        Number(a.document["scope"] === "project") -
        Number(b.document["scope"] === "project"),
    );

  log(
    `Found ${String(environments.length)} environment(s), ${String(concurrencyGroups.length)} concurrency group(s), ${String(steps.length)} step(s), ${String(documents.length)} pipeline document(s) and ${String(automations.length)} automation document(s).`,
  );

  assertValidDefinitionSpecs(steps);

  const environmentsClient = createEnvironmentsClient(
    opts.baseUrl,
    clientOptions,
  );
  await assertNamedEnvironmentsExist(
    steps,
    environments,
    opts.projectId,
    environmentsClient,
  );

  const publishedEnvironments: string[] = [];
  const unchangedEnvironments: string[] = [];
  for (const environment of environments) {
    const published = await publishEnvironment(
      environment,
      opts.projectId,
      environmentsClient,
      log,
    );
    (published ? publishedEnvironments : unchangedEnvironments).push(
      environment.name,
    );
  }

  const { publishedConcurrencyGroups, unchangedConcurrencyGroups } =
    await publishConcurrencyGroups(
      concurrencyGroups,
      opts.projectId,
      createConcurrencyGroupsClient(opts.baseUrl, clientOptions),
      log,
    );

  const stepsClient = createStepDefinitionsClient(opts.baseUrl, clientOptions);
  for (const spec of steps) {
    if (spec.version !== undefined) {
      log(
        `⚠ step ${spec.key}: "version" is deprecated and ignored; the server numbers step versions`,
      );
    }
    const upserted = await stepsClient.upsertFromSpec(opts.projectId, spec, {
      git,
    });
    log(`✓ step ${spec.key} v${String(upserted.version)} → upserted`);
    logTakeover(spec.key, upserted.takenOverFrom, log);
  }

  const pipelinesClient = createPipelineDefinitionsClient(
    opts.baseUrl,
    clientOptions,
  );
  const publishedPipelines: string[] = [];
  const unchangedPipelines: string[] = [];
  if (documents.length > 0) {
    const serverPipelines = await pipelinesClient.listByProjectId(
      opts.projectId,
    );
    const idByKey = new Map(serverPipelines.map((p) => [p.key, p.id]));
    for (const document of documents) {
      const published = await publishPipelineDocument(
        document,
        idByKey.get(document.key),
        opts.projectId,
        pipelinesClient,
        git,
        log,
      );
      (published ? publishedPipelines : unchangedPipelines).push(document.key);
    }
  }

  const automationsClient = createAutomationsClient(
    opts.baseUrl,
    clientOptions,
  );
  const publishedAutomations: string[] = [];
  const unchangedAutomations: string[] = [];
  const automationWarnings: string[] = [];
  for (const document of automations) {
    const { published, warnings } = await publishAutomationDocument(
      document,
      opts.projectId,
      automationsClient,
      git,
      log,
    );
    (published ? publishedAutomations : unchangedAutomations).push(
      document.key,
    );
    automationWarnings.push(
      ...warnings.map((warning) => `automation ${document.key}: ${warning}`),
    );
  }

  return {
    publishedEnvironments,
    unchangedEnvironments,
    publishedConcurrencyGroups,
    unchangedConcurrencyGroups,
    pushedSteps: steps.length,
    publishedPipelines,
    unchangedPipelines,
    publishedAutomations,
    unchangedAutomations,
    automationWarnings,
    mcpServers: pushedMcpServers(steps),
  };
}

/**
 * Fails before any upload when a step names an environment by string that is
 * neither collected locally nor on the server. Lists the server's
 * environments only when some name isn't collected.
 */
async function assertNamedEnvironmentsExist(
  steps: readonly StepDefinitionSpec[],
  environments: readonly CollectedEnvironment[],
  projectId: string,
  environmentsClient: EnvironmentsClient,
): Promise<void> {
  const local = new Set(environments.map((environment) => environment.name));
  const stepsByMissingName = new Map<string, string[]>();
  for (const step of steps) {
    if (step.environment?.kind !== "named") continue;
    const name = step.environment.name;
    if (local.has(name)) continue;
    stepsByMissingName.set(name, [
      ...(stepsByMissingName.get(name) ?? []),
      step.key,
    ]);
  }
  if (stepsByMissingName.size === 0) return;

  const onServer = new Set(
    (await environmentsClient.listByProjectId(projectId)).map(
      (environment) => environment.name,
    ),
  );
  const unknown = [...stepsByMissingName].filter(
    ([name]) => !onServer.has(name),
  );
  if (unknown.length === 0) return;
  throw new Error(
    [
      "Steps name environments that aren't defined locally or on the server:",
      ...unknown.map(
        ([name, keys]) =>
          `  "${name}" (used by ${[...new Set(keys)].join(", ")})`,
      ),
      "Define them with defineEnvironment in the pipeline-builder directory, then push again. Nothing was uploaded.",
    ].join("\n"),
  );
}

/** Returns false when the content matched the environment's latest version. */
async function publishEnvironment(
  { name, content, sourceFile }: CollectedEnvironment,
  projectId: string,
  environmentsClient: EnvironmentsClient,
  log: (msg: string) => void,
): Promise<boolean> {
  try {
    const result = await environmentsClient.publish(projectId, name, content);
    const version = String(result.version.version);
    log(
      result.published
        ? `✓ environment ${name} v${version} → published (${sourceFile})`
        : `✓ environment ${name} v${version} → unchanged (${sourceFile})`,
    );
    return result.published;
  } catch (error) {
    if (!(error instanceof EnvironmentsApiError)) throw error;
    const issues = error.issues.map(
      (issue) => `  ${issue.path || "/"}: ${issue.message}`,
    );
    throw new Error(
      [
        `Could not publish environment "${name}" (${sourceFile}): ${error.message}`,
        ...issues,
      ].join("\n"),
      { cause: error },
    );
  }
}

/**
 * Upserts each group whose settings differ from the server's. Lists the
 * server's named groups once, and only when there is a group to push.
 */
async function publishConcurrencyGroups(
  groups: readonly CollectedConcurrencyGroup[],
  projectId: string,
  client: ConcurrencyGroupsClient,
  log: (msg: string) => void,
): Promise<{
  publishedConcurrencyGroups: string[];
  unchangedConcurrencyGroups: string[];
}> {
  const publishedConcurrencyGroups: string[] = [];
  const unchangedConcurrencyGroups: string[] = [];
  if (groups.length === 0) {
    return { publishedConcurrencyGroups, unchangedConcurrencyGroups };
  }
  const onServer = new Map(
    (
      await withConcurrencyGroupError("Could not list concurrency groups", () =>
        client.listByProjectId(projectId),
      )
    ).map((group) => [group.name, group]),
  );
  for (const { key, content, sourceFile } of groups) {
    const current = onServer.get(key);
    const unchanged =
      current !== undefined &&
      current.per === content.per &&
      current.max === content.max &&
      current.waiting === content.waiting &&
      current.description === (content.description ?? null);
    if (!unchanged) {
      await withConcurrencyGroupError(
        `Could not publish concurrency group "${key}" (${sourceFile})`,
        () => client.upsert(projectId, key, content),
      );
    }
    log(
      `✓ concurrency group ${key} → ${unchanged ? "unchanged" : "published"} (${sourceFile})`,
    );
    (unchanged ? unchangedConcurrencyGroups : publishedConcurrencyGroups).push(
      key,
    );
  }
  return { publishedConcurrencyGroups, unchangedConcurrencyGroups };
}

/** Rethrows an API rejection with `context` in front of the server's message. */
async function withConcurrencyGroupError<T>(
  context: string,
  request: () => Promise<T>,
): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof ConcurrencyGroupsApiError)) throw error;
    throw new Error(`${context}: ${error.message}`, { cause: error });
  }
}

/** Returns false when the document matched the pipeline's latest version. */
async function publishPipelineDocument(
  { file, key, title, document }: PipelineDocumentFile,
  pipelineDefinitionId: string | undefined,
  projectId: string,
  pipelinesClient: PipelinesClient,
  git: PushGitBody,
  log: (msg: string) => void,
): Promise<boolean> {
  try {
    if (pipelineDefinitionId === undefined) {
      await pipelinesClient.create(
        {
          projectId,
          key,
          name: title ?? key,
          document,
        },
        { git },
      );
      log(`✓ pipeline ${key} → created and published (${file})`);
      return true;
    }
    const result = await pipelinesClient.publishVersion(
      pipelineDefinitionId,
      document,
      { git },
    );
    const version = String(result.version.version);
    log(
      result.published
        ? `✓ pipeline ${key} v${version} → published (${file})`
        : `✓ pipeline ${key} v${version} → unchanged (${file})`,
    );
    logTakeover(key, result.takenOverFrom, log);
    for (const warning of result.warnings) {
      log(`⚠ pipeline ${key}: ${warning}`);
    }
    return result.published;
  } catch (error) {
    rethrowPublishError(file, error);
  }
}

/**
 * `published` is false when the document matched the automation's latest
 * version; `warnings` are what the server warned about it.
 */
async function publishAutomationDocument(
  { file, key, document }: PipelineDocumentFile,
  projectId: string,
  automationsClient: AutomationsClient,
  git: PushGitBody,
  log: (msg: string) => void,
): Promise<{ published: boolean; warnings: string[] }> {
  try {
    const result = await automationsClient.publish(projectId, key, document, {
      git,
    });
    const latest = latestVersionSchema.safeParse(
      result.automation.latestVersion,
    );
    const version = latest.success ? ` v${String(latest.data.version)}` : "";
    log(
      result.published
        ? `✓ automation ${key}${version} → published (${file})`
        : `✓ automation ${key}${version} → unchanged (${file})`,
    );
    logTakeover(key, result.takenOverFrom, log);
    return { published: result.published, warnings: result.warnings };
  } catch (error) {
    rethrowPublishError(file, error);
  }
}

/** Rethrows an API rejection naming the file, with each document issue on its own line. */
function rethrowPublishError(
  file: string,
  // eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
  error: unknown,
): never {
  if (
    !(error instanceof PipelineDefinitionsApiError) &&
    !(error instanceof AutomationsApiError)
  ) {
    throw error;
  }
  const issues = error.issues.map((issue) =>
    issue.hint === undefined
      ? `  ${issue.path || "/"}: ${issue.message}`
      : `  ${issue.path || "/"}: ${issue.message}. ${issue.hint}`,
  );
  throw new Error(
    [`Could not publish ${file}: ${error.message}`, ...issues].join("\n"),
    { cause: error },
  );
}
