/** The mock server and builder-directory fixtures shared by the push tests. */

import {
  validateResponse,
  type DefinitionIssue,
} from "./push-from-directory-validate-mock";

export const AUTHORED_ENVIRONMENTS_JS = `
import { defineStep, Runtime } from ${JSON.stringify(new URL("../src/steps/index.ts", import.meta.url).href)};
export const first = defineStep({
  key: "named-first", name: "Named first", environment: "shared-build",
  agentPrompt: "Build the app",
});
export const second = defineStep({
  key: "named-second", name: "Named second", environment: "shared-build",
  agentPrompt: "Test the app",
});
export const inline = defineStep({
  key: "inline", name: "Inline", environment: { runtime: Runtime.managed.bun1() },
  agentPrompt: "Check the app",
});
export const defaultStep = defineStep({
  key: "default", name: "Default", agentPrompt: "Review the app",
});
`;

const ENVIRONMENTS_ENTRY = JSON.stringify(
  new URL("../src/environments/index.ts", import.meta.url).href,
);
const STEPS_ENTRY = JSON.stringify(
  new URL("../src/steps/index.ts", import.meta.url).href,
);

/** An exported environment, re-exported under a second name. */
export const FRONTEND_ENVIRONMENT_JS = `
import { defineEnvironment, Runtime } from ${ENVIRONMENTS_ENTRY};
export const frontend = defineEnvironment({
  name: "frontend",
  runtime: Runtime.managed.bun1(),
  vars: { NODE_ENV: "development" },
});
export const frontendAgain = frontend;
`;

/** An image environment and an agent step that uses it. */
export const IMAGE_ENVIRONMENT_JS = `
import { defineEnvironment, Runtime } from ${ENVIRONMENTS_ENTRY};
import { defineStep } from ${STEPS_ENTRY};
export const ci = defineEnvironment({
  name: "ci",
  runtime: Runtime.image("ghcr.io/acme/ci:1"),
});
export const lint = defineStep({
  key: "lint", name: "Lint", environment: ci, agentPrompt: "Lint it",
});
`;

/**
 * Steps using the exported `frontend`, an environment no file exports, and a
 * string name.
 */
export const HANDLE_STEPS_JS = (stringName: string) => `
import { defineEnvironment } from ${ENVIRONMENTS_ENTRY};
import { defineStep } from ${STEPS_ENTRY};
import { frontend } from "./environments.js";
const hidden = defineEnvironment({ name: "hidden", description: "develop" });
export const fixUi = defineStep({
  key: "fix-ui", name: "Fix UI", environment: frontend, agentPrompt: "Fix it",
});
export const useHidden = defineStep({
  key: "use-hidden", name: "Use hidden", environment: hidden, agentPrompt: "Go",
});
export const byName = defineStep({
  key: "by-name", name: "By name", environment: ${JSON.stringify(stringName)},
  agentPrompt: "Go",
});
`;

/** A second, different `frontend`. */
export const CONFLICTING_FRONTEND_JS = `
import { defineEnvironment } from ${ENVIRONMENTS_ENTRY};
export const otherFrontend = defineEnvironment({ name: "frontend", description: "main" });
`;

export type CapturedRequest = {
  url: string;
  method: string;
  body: unknown;
};

export async function readRequest(
  input: string | URL | Request,
): Promise<CapturedRequest> {
  const req = input as Request;
  const text = await req.clone().text();
  return {
    url: req.url,
    method: req.method,
    body: text.length > 0 ? JSON.parse(text) : undefined,
  };
}

export const BASE_URL = "https://scarn.example.com";

/** The `fetch` handed to `pushFromDirectory`: whatever `globalThis.fetch` is stubbed to. */
export const viaGlobalFetch = (input: RequestInfo | URL, init?: RequestInit) =>
  globalThis.fetch(input, init);

export function json(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export type ServerPipeline = {
  id: string;
  key: string;
  versions: string[];
};

/**
 * Mock fetch that records every request and keeps just enough server state
 * for a push: upserted steps, and pipelines whose versions are compared by
 * serialized document, the way the server compares content hashes.
 */
export function makeMockFetch(
  captured: CapturedRequest[],
  options: {
    serverEnvironments?: readonly string[];
    /** What the server warns about each published pipeline version. */
    pipelineWarnings?: readonly string[];
    /**
     * Keys a setup owns, mapped to the setup's key: the first push of each
     * takes it over and says so in `takenOverFrom`.
     */
    setupOwnedKeys?: Readonly<Record<string, string>>;
    /** Project connector ids already stored; omitted from a push, they're orphaned. */
    serverConnectors?: readonly string[];
    /** Answer the connectors route with 404, like a server without it. */
    connectorsRouteMissing?: boolean;
    /** Issues the validate route reports on top of its unknown-environment check. */
    validateIssues?: readonly DefinitionIssue[];
  } = {},
): typeof globalThis.fetch {
  const upsertedSteps: Array<{ id: string; key: string; version: number }> = [];
  const pipelines: ServerPipeline[] = [];
  const automations = new Map<string, string[]>();
  const environments = new Map<string, string[]>(
    (options.serverEnvironments ?? []).map((name) => [name, ["{}"]]),
  );
  const concurrencyGroups = new Map<string, ServerConcurrencyGroup>();
  const projectConnectors = new Map<string, string>(
    (options.serverConnectors ?? []).map((id) => [id, "{}"]),
  );
  let nextId = 1;
  const setupOwned = new Map(Object.entries(options.setupOwnedKeys ?? {}));
  const takeOver = (key: string) => {
    const setupKey = setupOwned.get(key);
    setupOwned.delete(key);
    if (setupKey === undefined) return null;
    const graduated = ![...setupOwned.values()].includes(setupKey);
    return { setupId: `setup-${setupKey}`, setupKey, graduated };
  };

  const environmentContract = (name: string) => ({
    id: `env-${name}`,
    projectId: "proj",
    name,
    description: null,
    latestVersion: environments.get(name)?.length ?? 0,
    updatedBy: { userId: "user-1", username: null },
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  const versionContract = (pipeline: ServerPipeline) => ({
    id: `${pipeline.id}-v${String(pipeline.versions.length)}`,
    pipelineDefinitionId: pipeline.id,
    version: pipeline.versions.length,
  });
  const pipelineContract = (pipeline: ServerPipeline) => ({
    id: pipeline.id,
    key: pipeline.key,
    currentVersion: versionContract(pipeline),
  });

  return (async (input: string | URL | Request) => {
    const req = await readRequest(input);
    captured.push(req);
    const path = new URL(req.url).pathname;

    const validated = validateResponse(req, environments, options);
    if (validated !== undefined) return validated;
    if (req.method === "GET" && path === "/api/step-definitions") {
      return json(upsertedSteps);
    }
    if (req.method === "PUT" && path === "/api/step-definitions") {
      const body = req.body as { key: string };
      const id = `step-${String(nextId++)}`;
      const version =
        upsertedSteps.filter((step) => step.key === body.key).length + 1;
      upsertedSteps.push({ id, key: body.key, version });
      return json({
        id,
        key: body.key,
        version,
        takenOverFrom: takeOver(body.key),
      });
    }
    if (req.method === "GET" && path.endsWith("/pipeline-definitions")) {
      return json(pipelines.map(pipelineContract));
    }
    if (req.method === "POST" && path === "/api/pipeline-definitions") {
      const body = req.body as { key: string; document: unknown };
      const pipeline: ServerPipeline = {
        id: `pipe-${String(nextId++)}`,
        key: body.key,
        versions: [JSON.stringify(body.document)],
      };
      pipelines.push(pipeline);
      return json(pipelineContract(pipeline));
    }
    const versions = /^\/api\/pipeline-definitions\/([^/]+)\/versions$/.exec(
      path,
    );
    if (req.method === "POST" && versions) {
      const pipeline = pipelines.find((p) => p.id === versions[1]);
      if (!pipeline) return json({ title: "Not found" }, 404);
      const document = JSON.stringify(
        (req.body as { document: unknown }).document,
      );
      const published = pipeline.versions.at(-1) !== document;
      if (published) pipeline.versions.push(document);
      return json({
        published,
        version: versionContract(pipeline),
        pipelineDefinition: pipelineContract(pipeline),
        warnings: options.pipelineWarnings ?? [],
        takenOverFrom: takeOver(pipeline.key),
      });
    }
    const automation = /^\/api\/projects\/[^/]+\/automations\/([^/]+)$/.exec(
      path,
    );
    if (req.method === "PUT" && automation) {
      const key = automation[1] ?? "";
      const versions = automations.get(key) ?? [];
      const document = JSON.stringify(
        (req.body as { document: unknown }).document,
      );
      const published = versions.at(-1) !== document;
      if (published) versions.push(document);
      automations.set(key, versions);
      return json({
        published,
        warnings: [],
        automation: {
          id: `auto-${key}`,
          key,
          enabled: false,
          latestVersion: { version: versions.length },
        },
        takenOverFrom: takeOver(key),
      });
    }
    if (
      req.method === "GET" &&
      /^\/api\/projects\/[^/]+\/environments$/.test(path)
    ) {
      return json([...environments.keys()].map(environmentContract));
    }
    const environment = /^\/api\/projects\/[^/]+\/environments\/([^/]+)$/.exec(
      path,
    );
    if (req.method === "PUT" && environment) {
      const name = environment[1] ?? "";
      const content = (req.body as { content: unknown }).content;
      const versions = environments.get(name) ?? [];
      const serialized = JSON.stringify(content);
      const published = versions.at(-1) !== serialized;
      if (published) versions.push(serialized);
      environments.set(name, versions);
      return json({
        environment: environmentContract(name),
        version: {
          id: `env-${name}-v${String(versions.length)}`,
          environmentId: `env-${name}`,
          version: versions.length,
          content,
          contentHash: serialized,
          createdBy: { userId: "user-1", username: null },
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        published,
      });
    }
    if (
      req.method === "PUT" &&
      /^\/api\/projects\/[^/]+\/connectors$/.test(path)
    ) {
      if (options.connectorsRouteMissing) {
        return json({ title: "Not Found", code: "NOT_FOUND" }, 404);
      }
      return json(putConnectors(projectConnectors, req.body));
    }
    const groupResponse = concurrencyGroupResponse(
      req,
      path,
      concurrencyGroups,
    );
    if (groupResponse !== undefined) return groupResponse;
    if (req.method === "GET") {
      return json([]);
    }
    return json({ id: "x" });
  }) as unknown as typeof globalThis.fetch;
}

/** The mock connectors route: replaces what it's sent, orphans the rest. */
function putConnectors(
  stored: Map<string, string>,
  body: CapturedRequest["body"],
) {
  const sent = (body as { connectors: { id: string }[] }).connectors;
  const published: string[] = [];
  const created: string[] = [];
  const unchanged: string[] = [];
  for (const connector of sent) {
    const serialized = JSON.stringify(connector);
    if (!stored.has(connector.id)) created.push(connector.id);
    (stored.get(connector.id) === serialized ? unchanged : published).push(
      connector.id,
    );
    stored.set(connector.id, serialized);
  }
  const sentIds = new Set(sent.map((connector) => connector.id));
  const orphaned = [...stored.keys()].filter((id) => !sentIds.has(id));
  return { published, created, unchanged, orphaned, reconnectRequired: [] };
}

type ServerConcurrencyGroup = {
  per: string;
  max: number;
  waiting: number;
  description?: string;
};

/** The mock server's named concurrency-group routes: list and full-replace upsert. */
function concurrencyGroupResponse(
  req: CapturedRequest,
  path: string,
  groups: Map<string, ServerConcurrencyGroup>,
): Response | undefined {
  const contract = (key: string, group: ServerConcurrencyGroup) => ({
    id: `cg-${key}`,
    projectId: "proj",
    kind: "named",
    name: key,
    per: group.per,
    max: group.max,
    waiting: group.waiting,
    description: group.description ?? null,
    liveTasks: 0,
    waitingTasks: 0,
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  if (
    req.method === "GET" &&
    /^\/api\/projects\/[^/]+\/concurrency-groups$/.test(path)
  ) {
    return json([...groups].map(([key, group]) => contract(key, group)));
  }
  const match = /^\/api\/projects\/[^/]+\/concurrency-groups\/([^/]+)$/.exec(
    path,
  );
  if (req.method !== "PUT" || !match) return undefined;
  const key = match[1] ?? "";
  const body = req.body as Omit<ServerConcurrencyGroup, "per"> & {
    per?: string;
  };
  const group = { ...body, per: body.per ?? "workItem" };
  groups.set(key, group);
  return json(contract(key, group));
}

const CONCURRENCY_GROUPS_ENTRY = JSON.stringify(
  new URL("../src/concurrency-groups/index.ts", import.meta.url).href,
);

/** An exported group, re-exported under a second name. */
export const BRANCH_GROUP_JS = `
import { defineConcurrencyGroup } from ${CONCURRENCY_GROUPS_ENTRY};
export const branch = defineConcurrencyGroup({ key: "branch", max: 1, waiting: 5 });
export const branchAgain = branch;
`;

/** Steps reaching the exported \`branch\` and a group no file exports. */
export const GROUP_STEPS_JS = `
import { defineConcurrencyGroup } from ${CONCURRENCY_GROUPS_ENTRY};
import { defineStep } from ${STEPS_ENTRY};
import { branch } from "./concurrency.js";
const jira = defineConcurrencyGroup({ key: "jira", per: "project", max: 1, waiting: 0 });
export const proposeFix = defineStep({
  key: "propose-fix",
  name: "Propose fix",
  agentPrompt: "Fix it",
  concurrency: [{ max: 1, waiting: 0 }, branch],
});
export const jiraSync = defineStep({
  key: "jira-sync",
  name: "Jira sync",
  agentPrompt: "Sync",
  concurrency: jira,
});
`;

/** A second, different \`branch\`. */
export const CONFLICTING_BRANCH_JS = `
import { defineConcurrencyGroup } from ${CONCURRENCY_GROUPS_ENTRY};
export const otherBranch = defineConcurrencyGroup({ key: "branch", max: 2, waiting: 5 });
`;

export const STEP_A_JS = `
export const stepA = {
  key: "step-a",
  name: "Step A",
  description: null,
  kind: "user_defined",
  status: "active",
  prompt: null,
  inputSchemaJson: null,
  resultSchemaJson: null,
  opencodeMcpJson: null,
};
`;

export const STEP_AND_PIPELINE_JS = (key: string) => `
${STEP_A_JS}
export default {
  key: ${JSON.stringify(key)},
  name: ${JSON.stringify(key)},
  start: "step-a",
  nodes: { "step-a": { type: "step", step: "step-a" } },
};
`;

export const PIPELINE_DOCUMENT = (key: string, title: string) => ({
  schemaVersion: 1,
  key,
  title,
  start: { node: "a" },
  nodes: { a: { kind: "step", step: "step-a" } },
});
