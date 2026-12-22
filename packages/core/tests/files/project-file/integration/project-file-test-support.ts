import { createApp } from "@scarn/api/app";
import { InMemoryObjectStore } from "@/artifacts/infra/in-memory-object-store";
import type { PlanId } from "@/billing/plan/contracts/plan-contracts";
import { currentBillingPeriod } from "@/billing/usage-meter/domain/billing-period";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createFileUpload } from "@/files/project-file/application/create-file-upload";
import { recordFileUpload } from "@/files/project-file/application/record-file-upload";
import type { FilesActor } from "@/files/project-file/domain/files-actor";
import { createAppContext } from "@/lib/di";
import type { TimeProvider } from "@/lib/time-provider";
import { createScarnTreaty } from "tests/treaty";
import { unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";

export {
  movableClock,
  rejectionOf,
} from "tests/store/store-entry/integration/store-test-support";

/**
 * An in-memory object store that mints presigned URLs naming the key, so a
 * test can "upload" by putting the object under the key in the URL.
 */
export class PresigningObjectStore extends InMemoryObjectStore {
  override getPresignedGetUrl(key?: string): Promise<string | null> {
    return Promise.resolve(`https://store.test/get/${key ?? ""}`);
  }

  override getPresignedPutUrl(key?: string): Promise<string | null> {
    return Promise.resolve(`https://store.test/put/${key ?? ""}`);
  }
}

const PUT_URL_PREFIX = "https://store.test/put/";

export const createFilesTestHarness = (timeProvider: TimeProvider) => {
  const objectStore = new PresigningObjectStore();
  const appContext = createAppContext({ timeProvider, objectStore });
  const apiClient = createScarnTreaty(createApp(appContext));
  const deps = {
    projectFileRepo: appContext.projectFileRepo,
    projectFileUploadRepo: appContext.projectFileUploadRepo,
    artifactRepo: appContext.artifactRepo,
    artifactBundleRepo: appContext.artifactBundleRepo,
    projectRepo: appContext.projectRepo,
    usageMeterRepo: appContext.usageMeterRepo,
    createUserAuthorizationService: appContext.createUserAuthorizationService,
    domainEventDispatcher: appContext.domainEventDispatcher,
    objectStore,
    timeProvider,
  };
  const period = currentBillingPeriod(timeProvider.now());

  /** A new user, a project they own and their org's meter on `planId`. */
  const newProject = async (
    label: string,
    planId: PlanId = "free",
    storageBytes = 0,
  ): Promise<{
    projectId: UuidV7;
    orgId: UuidV7;
    actor: FilesActor;
    ownerUserId: UuidV7;
    authHeaders: Record<string, string>;
  }> => {
    const owner = await createTestUserAndSession({
      email: `files-${label}-${crypto.randomUUID()}@example.com`,
    });
    const created = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: `Files ${label} ${crypto.randomUUID()}`,
          description: null,
          gitUrl: "https://github.com/example/files.git",
        },
        { headers: owner.authHeaders },
      ),
    );
    const projectId = parseUuidV7(created.id);
    const project = await appContext.projectRepo.load(projectId);
    if (!project) {
      throw new Error("Expected the project to exist");
    }
    await appContext.usageMeterRepo.save(
      UsageMeter.rehydrate({
        orgId: project.orgId,
        period,
        planId,
        writes: 0,
        reads: 0,
        storageBytes,
        signalTokens: 0,
      }),
    );
    return {
      projectId,
      orgId: project.orgId,
      ownerUserId: parseUuidV7(owner.userId),
      authHeaders: owner.authHeaders,
      actor: {
        kind: "user",
        userAuthz: appContext.createUserAuthorizationService(
          parseUuidV7(owner.userId),
        ),
      },
    };
  };

  const meterBytes = async (orgId: UuidV7): Promise<number> => {
    const meter = await appContext.usageMeterRepo.loadForPeriod(orgId, period);
    return meter?.storageBytes ?? 0;
  };

  /** Puts `body` where the upload URL points, as a client's PUT would. */
  const putToUploadUrl = async (uploadUrl: string, body: string) => {
    await objectStore.putObject({
      key: uploadUrl.slice(PUT_URL_PREFIX.length),
      body,
    });
  };

  /** Creates an upload, PUTs `body` and records it. */
  const writeFile = async (
    project: { projectId: UuidV7; actor: FilesActor },
    path: string,
    body: string,
    options: { ifRevision?: number; contentType?: string } = {},
  ) => {
    const size = new TextEncoder().encode(body).byteLength;
    const upload = await createFileUpload(
      project.actor,
      {
        projectId: project.projectId,
        path,
        sizeBytes: size,
        ...options,
      },
      deps,
    );
    await putToUploadUrl(upload.uploadUrl, body);
    return await recordFileUpload(
      project.actor,
      {
        projectId: project.projectId,
        uploadId: upload.uploadId,
        sizeBytes: size,
      },
      deps,
    );
  };

  const readObject = async (objectKey: string): Promise<string | null> => {
    const object = await objectStore.getObject(objectKey);
    return object ? new TextDecoder().decode(object.body) : null;
  };

  return {
    appContext,
    apiClient,
    objectStore,
    deps,
    newProject,
    meterBytes,
    putToUploadUrl,
    writeFile,
    readObject,
  };
};
