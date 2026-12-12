import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getProjectInputSchema } from "@scarn/core/projects/project/contracts/project-contracts";
import { getProjectSetupStatus } from "@scarn/core/projects/project/application/get-project-setup-status";
import { projectSetupStatusSchema } from "@scarn/core/projects/project/contracts/project-setup-status-contracts";
import { listMyMachines } from "@scarn/core/machines/machine/application/list-my-machines";
import { removeMachine } from "@scarn/core/machines/machine/application/remove-machine";
import {
  machineParamsSchema,
  myMachineSchema,
  removeMachineResponseSchema,
} from "@scarn/core/machines/machine/contracts/machine-read-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

/**
 * Machines (ADR 0028): the caller's own CLI installs under `/me/machines`,
 * and a project's setup status, which reads presence from the work-signal DO.
 * Read only toward the machines themselves; nothing here drives a worker.
 */
export const createMachineRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/setup-status",
      {
        params: z.object({ projectId: getProjectInputSchema }),
        response: responseSchemas({
          200: projectSetupStatusSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: { operationId: "getProjectSetupStatus", tags: ["Projects"] },
      },
      async ({ params: { projectId }, auth }) =>
        await getProjectSetupStatus(parseUuidV7(projectId), {
          userAuthz: auth.userAuthz,
          projectRepo: appContext.projectRepo,
          pipelineGraphRepo: appContext.pipelineGraphRepo,
          machineRepo: appContext.machineRepo,
          usageMeterRepo: appContext.usageMeterRepo,
          workSignalPresence: appContext.workSignalPresence,
          workSignalConnection: appContext.workSignalConnection,
          timeProvider: appContext.timeProvider,
        }),
    )
    .get(
      "/me/machines",
      {
        response: responseSchemas({
          200: z.array(myMachineSchema),
          ...stdErrors,
        }),
        detail: { operationId: "listMyMachines", tags: ["Machines"] },
      },
      async ({ auth }) =>
        await listMyMachines({
          userAuthz: auth.userAuthz,
          machineRepo: appContext.machineRepo,
        }),
    )
    .delete(
      "/me/machines/:machineId",
      {
        params: machineParamsSchema,
        response: responseSchemas({
          200: removeMachineResponseSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: { operationId: "removeMyMachine", tags: ["Machines"] },
      },
      async ({ params, auth }) =>
        await removeMachine(machineParamsSchema.parse(params).machineId, {
          userAuthz: auth.userAuthz,
          machineRepo: appContext.machineRepo,
        }),
    );
