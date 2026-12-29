import type { TaskReadClient } from "@scarn/shared-core";
import { resolveScarnBaseUrl } from "@scarn/worker";
import { connectApi } from "./cli-api-client";
import { connectProject, type ProjectArguments } from "./connect-project";
import { PROJECT_ACTIONS } from "./resolve-project-ref";
import {
  createWorkItemRefPorts,
  resolveWorkItemRef,
  type ResolvedWorkItemRef,
} from "./resolve-work-item-ref";
import { clientView } from "./api-client-views";

/**
 * How `scarn tasks` and `scarn task-runs` reach the API; tests pass fakes.
 */

type ReadConnection = {
  client: TaskReadClient;
};

export interface TaskReadDependencies {
  connect(args: { baseUrl: string | undefined }): Promise<ReadConnection>;
  connectProject(
    args: ProjectArguments,
  ): Promise<ReadConnection & { projectId: string }>;
  resolveRef(ref: string, args: ProjectArguments): Promise<ResolvedWorkItemRef>;
}

export const realTaskReadDependencies: TaskReadDependencies = {
  async connect(args) {
    const api = await connectApi(resolveScarnBaseUrl(args.baseUrl));
    return { client: clientView<TaskReadClient>(api.client) };
  },
  async connectProject(args) {
    const api = await connectProject(args, PROJECT_ACTIONS.inspect);
    return {
      client: clientView<TaskReadClient>(api.client),
      projectId: api.projectId,
    };
  },
  resolveRef: (ref, args) =>
    resolveWorkItemRef(ref, createWorkItemRefPorts(args)),
};
