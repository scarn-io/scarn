import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { StarterContract } from "../contracts/starter-contracts";
import type { Starter } from "../domain/starter";
import { STARTERS } from "../domain/starters";
import { validateStarter } from "./validate-starter";

/** A starter as the builder receives it: step definitions resolved to upsert inputs, plus what the validators found. */
export const starterToContract = (starter: Starter): StarterContract => {
  const issues = validateStarter(starter);
  return {
    key: starter.key,
    name: starter.name,
    pitch: starter.pitch,
    trigger: starter.trigger,
    steps: starter.steps.map((step) => ({
      ...step,
      version: 1,
      retry: [],
      maxTurns: null,
      grantRequests: false,
      status: "active",
    })),
    pipeline: starter.pipeline as unknown as AnyJsonObject,
    automation: starter.automation as unknown as AnyJsonObject | null,
    issues,
  };
};

/** `GET /projects/:projectId/builder/starters`: every starter, for anyone who can read the project's pipelines. */
export const listStarters = async (
  projectId: UuidV7,
  {
    userAuthz,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<StarterContract[]> => {
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
    dbExecutor,
  });
  return STARTERS.map(starterToContract);
};
