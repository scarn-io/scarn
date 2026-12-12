import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { installLibrarySetup } from "@scarn/core/pipeline-definitions/setup/application/install-library-setup";
import {
  getSetup,
  getSetupByKey,
} from "@scarn/core/pipeline-definitions/setup/application/get-setup";
import { getSetupCode } from "@scarn/core/pipeline-definitions/setup/application/get-setup-code";
import {
  setupCodeSchema,
  setupSchema,
} from "@scarn/core/pipeline-definitions/setup/contracts/setup-contracts";
import {
  reconfigureSetup,
  upgradeSetup,
} from "@scarn/core/pipeline-definitions/setup/application/rebuild-library-setup";
import { uninstallSetup } from "@scarn/core/pipeline-definitions/setup/application/uninstall-setup";
import {
  rebuildSetupResultSchema,
  reconfigureSetupBodySchema,
  uninstallSetupResultSchema,
} from "@scarn/core/pipeline-definitions/setup/contracts/setup-action-contracts";
import {
  installLibrarySetupBodySchema,
  installLibrarySetupResultSchema,
} from "@scarn/core/pipeline-definitions/setup/contracts/install-library-setup-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { responseSchemas } from "../response-schemas";

const actionErrors = {
  400: apiErrorResponseSchema,
  401: apiErrorResponseSchema,
  403: apiErrorResponseSchema,
  404: apiErrorResponseSchema,
  409: apiErrorResponseSchema,
  422: apiErrorResponseSchema,
  500: apiErrorResponseSchema,
  503: apiErrorResponseSchema,
};

const projectParamsSchema = z.object({ projectId: uuidV7Schema });
const setupParamsSchema = z.object({
  projectId: uuidV7Schema,
  setupId: uuidV7Schema,
});
const setupByKeyParamsSchema = z.object({
  projectId: uuidV7Schema,
  key: z.string().min(1),
});

/** Setups: library entries installed into a project. */
export const createSetupRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .post(
      "/projects/:projectId/setups",
      {
        params: projectParamsSchema,
        body: installLibrarySetupBodySchema,
        response: responseSchemas({
          200: installLibrarySetupResultSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
          503: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "installLibrarySetup",
          tags: ["Setups"],
          description:
            "Installs a library entry as a setup: builds it with the server's bundled `@scarn/sdk` under `baseKey` (the entry's `defaultBaseKey` when omitted) and, in one transaction, writes its steps, pipeline and automation, owned by the setup, with origin `library:<entryRef>@<version>`. Installing turns it on: the versions are active and the automation is enabled with the caller as who enabled it. Nothing is written on any error: 404 `LIBRARY_ENTRY_NOT_FOUND`, 422 `LIBRARY_OPTIONS_INVALID` (`meta.issues`), 422 `SETUP_AUTOMATION_NOT_PROJECT_SCOPE` for a work-item automation, 503 `LIBRARY_PACKAGE_UNAVAILABLE` for an entry with code steps when the server doesn't know the package's integrity, 409 `SETUP_KEY_TAKEN` when the base key or any derived key is taken (`meta.clashes`, each with its `owner`: git or a setup; `meta.suggestedBaseKey`), and 422 validation errors for the built documents. Requires `pipelines:write`.",
        },
      },
      async ({ params, body, auth }) =>
        await installLibrarySetup(
          {
            ...installLibrarySetupBodySchema.parse(body),
            projectId: projectParamsSchema.parse(params).projectId,
          },
          { ...appContext, userAuthz: auth.userAuthz },
        ),
    )
    .get(
      "/projects/:projectId/setups/:setupId",
      {
        params: setupParamsSchema,
        response: responseSchemas({
          200: setupSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getSetup",
          tags: ["Setups"],
          description:
            "A setup, archived or not: its `state` (`active`; `graduating` once a push has taken over one of its keys; `graduated` once it owns none) and every key it owns or owned, with `ownedUntil` set on the keys a push took over. 404 `SETUP_NOT_FOUND`. Requires `executions:read`.",
        },
      },
      async ({ params, auth }) =>
        await getSetup(setupParamsSchema.parse(params), {
          userAuthz: auth.userAuthz,
          setupRepo: appContext.setupRepo,
          libraryPackageInfo: appContext.libraryPackageInfo,
        }),
    )
    .get(
      "/projects/:projectId/setups/by-key/:key",
      {
        params: setupByKeyParamsSchema,
        response: responseSchemas({
          200: setupSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getSetupByKey",
          tags: ["Setups"],
          description:
            "The live (not uninstalled) setup with base key `key`, shaped as `getSetup`. 404 `SETUP_NOT_FOUND` when no live setup has that key. Requires `executions:read`.",
        },
      },
      async ({ params, auth }) =>
        await getSetupByKey(setupByKeyParamsSchema.parse(params), {
          userAuthz: auth.userAuthz,
          setupRepo: appContext.setupRepo,
          libraryPackageInfo: appContext.libraryPackageInfo,
        }),
    )
    .get(
      "/projects/:projectId/setups/:setupId/code",
      {
        params: setupParamsSchema,
        response: responseSchemas({
          200: setupCodeSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getSetupCode",
          tags: ["Setups"],
          description:
            "The setup as `@scarn/sdk` code: the files that, pushed from a repo, define what the setup owns now. An active library setup renders as its library entry built from its options; a custom or graduating setup renders the steps, pipeline and automation it still owns, written out. 404 `SETUP_NOT_FOUND`, 409 `SETUP_NOTHING_TO_RENDER` for a graduated or uninstalled setup, 422 `SETUP_NOT_RENDERABLE` when its definitions can't be written as code (`meta.reason`). Requires `executions:read`.",
        },
      },
      async ({ params, auth }) =>
        await getSetupCode(setupParamsSchema.parse(params), {
          userAuthz: auth.userAuthz,
          setupRepo: appContext.setupRepo,
          stepDefinitionRepo: appContext.stepDefinitionRepo,
          taskExecutionConfigRepo: appContext.taskExecutionConfigRepo,
          pipelineGraphRepo: appContext.pipelineGraphRepo,
          automationRepo: appContext.automationRepo,
        }),
    )
    .post(
      "/projects/:projectId/setups/:setupId/reconfigure",
      {
        params: setupParamsSchema,
        body: reconfigureSetupBodySchema,
        response: responseSchemas({ 200: rebuildSetupResultSchema, ...actionErrors }),
        detail: {
          operationId: "reconfigureSetup",
          tags: ["Setups"],
          description:
            "Reconfigure: rebuilds a library setup with new `options` at its version and base key, in one transaction. Only what changed gets a new version; an owned definition the new build no longer returns is archived (an automation is disabled), and the automation keeps its enabled state. The server builds with its bundled `@scarn/sdk` only, so a setup built with another version is 409 `SETUP_UPGRADE_REQUIRED` (upgrade first). Nothing is written on any error: 404 `SETUP_NOT_FOUND`, 409 `SETUP_NOT_ACTIVE` (graduating, graduated or uninstalled), 409 `SETUP_NOT_LIBRARY`, 422 `LIBRARY_OPTIONS_INVALID`, 409 `SETUP_REBUILD_BREAKS_DEPENDENTS` when a definition outside the setup uses a step whose input or result schema would change or a definition that would be archived (`meta.dependents`), 409 `SETUP_KEY_TAKEN` for a new key already in use. Requires `pipelines:write`.",
        },
      },
      async ({ params, body, auth }) =>
        await reconfigureSetup(
          {
            ...setupParamsSchema.parse(params),
            ...reconfigureSetupBodySchema.parse(body),
          },
          { ...appContext, userAuthz: auth.userAuthz },
        ),
    )
    .post(
      "/projects/:projectId/setups/:setupId/upgrade",
      {
        params: setupParamsSchema,
        response: responseSchemas({ 200: rebuildSetupResultSchema, ...actionErrors }),
        detail: {
          operationId: "upgradeSetup",
          tags: ["Setups"],
          description:
            "Upgrade: rebuilds a library setup with its stored options and base key at the server's bundled `@scarn/sdk` version, which becomes its `resolvedVersion` and `versionSpec`; writes as Reconfigure does. 422 `SETUP_OPTIONS_STALE` when the stored options no longer fit the entry (reconfigure first); otherwise the same errors as Reconfigure, without `SETUP_UPGRADE_REQUIRED`. Requires `pipelines:write`.",
        },
      },
      async ({ params, auth }) =>
        await upgradeSetup(setupParamsSchema.parse(params), {
          ...appContext,
          userAuthz: auth.userAuthz,
        }),
    )
    .delete(
      "/projects/:projectId/setups/:setupId",
      {
        params: setupParamsSchema,
        response: responseSchemas({
          200: uninstallSetupResultSchema,
          ...actionErrors,
        }),
        detail: {
          operationId: "uninstallSetup",
          tags: ["Setups"],
          description:
            "Uninstall: in one transaction, archives every definition whose key the setup still owns (step versions and the pipeline are archived; the automation is disabled) and archives the setup, in any state. Keys a push took over are left alone, and the setup keeps listing its keys. Nothing is written on any error: 404 `SETUP_NOT_FOUND`, 409 `SETUP_NOT_ACTIVE` when already uninstalled, 409 `SETUP_HAS_DEPENDENTS` naming each definition outside the setup that uses one of its keys (`meta.dependents`). Requires `pipelines:write`.",
        },
      },
      async ({ params, auth }) =>
        await uninstallSetup(setupParamsSchema.parse(params), {
          ...appContext,
          userAuthz: auth.userAuthz,
        }),
    );
