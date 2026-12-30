/**
 * `PUT /projects/:projectId/connectors`: stores the project connectors a
 * push collected (ADR 0041, plan decisions 12–16).
 *
 * - Every definition must pass `parseProjectConnectorDefinition` (the
 *   connector format and the SDK's `connectorConfigProblems`) and use an id
 *   no catalog connector has; one
 *   bad definition fails the whole push before anything is written.
 * - Each pushed connector is inserted or overwritten. One whose definition
 *   is unchanged keeps its `pushed_at`.
 * - A stored connector the push doesn't contain is kept, orphaned.
 * - Each connection to a connector whose definition changed is checked
 *   against its copy in the same transaction (decision 16,
 *   `requireReconnectOnConnectorChange`); one that needs approval again
 *   moves to `reconnect_required` and is listed in `reconnectRequired`.
 *   Connections to an orphaned connector are left alone.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  requireReconnectOnConnectorChange,
  type RequireReconnectOnConnectorChangeDeps,
} from "../../managed-mcp-connection/application/require-reconnect-on-connector-change";
import { parseProjectConnectorDefinition } from "./parse-project-connector-definition";
import {
  putProjectConnectorsInputSchema,
  type PutProjectConnectorsInput,
  type PutProjectConnectorsResult,
} from "../contracts/project-connector-push-contracts";
import {
  ProjectConnectorEntity,
  type ProjectConnectorDefinitionDocument,
} from "../domain/project-connector-entity";
import type { ProjectConnectorRepo } from "./project-connector-repo";

export type PutProjectConnectorsDeps = RequireReconnectOnConnectorChangeDeps & {
  userAuthz: UserAuthorizationService;
  projectConnectorRepo: ProjectConnectorRepo;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

/** A pushed connector whose stored definition changed, or that is new. */
export type ChangedProjectConnector = {
  connector: ProjectConnectorEntity;
  /** The definition stored before this push; null for a new connector. */
  previous: ProjectConnectorDefinitionDocument | null;
};

/** Why a pushed connector can't be stored, by its publish code. */
export type ProjectConnectorProblem = {
  index: number;
  connectorId: string | null;
  code:
    | "CONNECTOR_ID_RESERVED"
    | "PROJECT_CONNECTOR_AUTH_UNSUPPORTED"
    | "PROJECT_CONNECTOR_INVALID"
    | "PROJECT_CONNECTOR_DUPLICATE";
  problems: readonly string[];
};

/**
 * Parses every definition (`parseProjectConnectorDefinition`) and returns
 * the valid ones with every problem: a catalog connector's id, a sign-in
 * method a project connector can't have, an invalid definition, or a valid
 * one whose id an earlier valid one already sent.
 */
export const findProjectConnectorProblems = (
  connectors: readonly Record<string, unknown>[],
): {
  definitions: ProjectConnectorDefinitionDocument[];
  problems: ProjectConnectorProblem[];
} => {
  const definitions: ProjectConnectorDefinitionDocument[] = [];
  const problems: ProjectConnectorProblem[] = [];
  const seen = new Set<string>();
  for (const [index, json] of connectors.entries()) {
    const connectorId = typeof json["id"] === "string" ? json["id"] : null;
    const result = parseProjectConnectorDefinition(json);
    if (!result.success) {
      problems.push({
        index,
        connectorId,
        code: result.code,
        problems: result.problems,
      });
      continue;
    }
    const definition = result.definition as ProjectConnectorDefinitionDocument;
    if (seen.has(definition.id)) {
      problems.push({
        index,
        connectorId: definition.id,
        code: "PROJECT_CONNECTOR_DUPLICATE",
        problems: [`Connector "${definition.id}" is sent more than once`],
      });
      continue;
    }
    seen.add(definition.id);
    definitions.push(definition);
  }
  return { definitions, problems };
};

/**
 * Checks every definition and returns them, or throws the first failure:
 * `CONNECTOR_ID_RESERVED` for a catalog connector's id,
 * `PROJECT_CONNECTOR_AUTH_UNSUPPORTED` for a `githubApp` sign-in method,
 * `PROJECT_CONNECTOR_DUPLICATE` for an id sent twice, and
 * `PROJECT_CONNECTOR_INVALID` naming each invalid connector and its
 * problems. All are 422.
 */
export const checkProjectConnectorDefinitions = (
  connectors: readonly Record<string, unknown>[],
): ProjectConnectorDefinitionDocument[] => {
  const { definitions, problems } = findProjectConnectorProblems(connectors);
  const reserved = problems.find(
    (problem) => problem.code === "CONNECTOR_ID_RESERVED",
  );
  if (reserved) {
    const id = String(reserved.connectorId);
    throw new CoreValidationError(
      `CONNECTOR_ID_RESERVED: connector "${id}" uses the id of a catalog connector. Import the catalog connector from "@scarn/sdk/connectors" instead, or give your connector another id.`,
      "CONNECTOR_ID_RESERVED",
      { connectorId: id },
    );
  }
  const unsupported = problems.find(
    (problem) => problem.code === "PROJECT_CONNECTOR_AUTH_UNSUPPORTED",
  );
  if (unsupported) {
    const connector =
      unsupported.connectorId === null
        ? `at index ${String(unsupported.index)}`
        : `"${unsupported.connectorId}"`;
    throw new CoreValidationError(
      `PROJECT_CONNECTOR_AUTH_UNSUPPORTED: connector ${connector}: ${unsupported.problems.join("; ")}`,
      "PROJECT_CONNECTOR_AUTH_UNSUPPORTED",
      { connectorId: unsupported.connectorId, problems: unsupported.problems },
    );
  }
  const invalid = problems
    .filter((problem) => problem.code === "PROJECT_CONNECTOR_INVALID")
    .map((problem) => ({
      connector:
        problem.connectorId === null
          ? `at index ${String(problem.index)}`
          : `"${problem.connectorId}"`,
      problems: problem.problems,
    }));
  if (invalid.length > 0) {
    throw new CoreValidationError(
      `Invalid project connectors:\n${invalid
        .map(
          ({ connector, problems }) => `- ${connector}: ${problems.join("; ")}`,
        )
        .join("\n")}`,
      "PROJECT_CONNECTOR_INVALID",
      { connectors: invalid },
    );
  }
  const duplicate = problems.find(
    (problem) => problem.code === "PROJECT_CONNECTOR_DUPLICATE",
  );
  if (duplicate) {
    throw new CoreValidationError(
      `Connector "${String(duplicate.connectorId)}" is sent more than once`,
      "PROJECT_CONNECTOR_DUPLICATE",
      { connectorId: duplicate.connectorId },
    );
  }
  return definitions;
};

/** Requires `pipelines:write`, like the rest of push. */
export const putProjectConnectors = async (
  input: PutProjectConnectorsInput,
  deps: PutProjectConnectorsDeps,
): Promise<PutProjectConnectorsResult> => {
  const { userAuthz, projectConnectorRepo, timeProvider, dbExecutor } = deps;
  const parsed = putProjectConnectorsInputSchema.parse(input);
  const projectId: UuidV7 = parsed.projectId;
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
  });
  const definitions = checkProjectConnectorDefinitions(parsed.connectors);

  const run = async (tx: DbExecutor): Promise<PutProjectConnectorsResult> => {
    const now = timeProvider.now();
    const stored = new Map(
      (
        await projectConnectorRepo.listByProject(
          projectId,
          { lockForPush: true },
          tx,
        )
      ).map((connector) => [connector.connectorId, connector]),
    );
    const changed: ChangedProjectConnector[] = [];
    const unchanged: string[] = [];
    const pushed = definitions.map((definition) => {
      const existing = stored.get(definition.id);
      if (existing === undefined) {
        const connector = ProjectConnectorEntity.create({
          projectId,
          definition,
          pushedByUserId: userAuthz.actorId,
          now,
        });
        changed.push({ connector, previous: null });
        return connector;
      }
      const connector = existing.pushedAgain({
        definition,
        pushedByUserId: userAuthz.actorId,
        now,
      });
      if (existing.differsFrom(definition)) {
        changed.push({ connector, previous: existing.definition });
      } else {
        unchanged.push(definition.id);
      }
      return connector;
    });
    const { orphanedConnectorIds } = await projectConnectorRepo.replaceForPush(
      { projectId, pushed, now },
      tx,
    );
    const reconnectRequired = await requireReconnectOnConnectorChange(
      {
        projectId,
        changed: changed
          .filter(({ previous }) => previous !== null)
          .map(({ connector }) => connector),
        actorUserId: userAuthz.actorId,
        now,
      },
      deps,
      tx,
    );
    return {
      published: changed.map(({ connector }) => connector.connectorId),
      created: changed
        .filter(({ previous }) => previous === null)
        .map(({ connector }) => connector.connectorId),
      unchanged,
      orphaned: orphanedConnectorIds,
      reconnectRequired,
    };
  };

  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
