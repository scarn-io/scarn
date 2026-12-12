import { z } from "zod";
import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  libraryCatalog,
  libraryEntryRef,
  type LibraryEntry,
} from "@scarn/sdk/library";
import type { LibraryEntryContract } from "../contracts/library-contracts";
import {
  defaultLibraryBuild,
  libraryBuildToBundle,
  libraryBuildTrigger,
} from "../domain/library-bundle";

/** A library entry as the builder lists it, with its default build as a bundle when the builder can open it. */
export const libraryEntryToContract = (
  entry: LibraryEntry,
): LibraryEntryContract => {
  const build = defaultLibraryBuild(entry);
  const bundle = libraryBuildToBundle(build);
  return {
    ref: libraryEntryRef(entry),
    publisher: entry.publisher,
    key: entry.key,
    name: entry.name,
    pitch: entry.pitch,
    descriptionMarkdown: entry.descriptionMarkdown,
    tags: [...entry.tags],
    defaultBaseKey: entry.defaultBaseKey,
    optionsSchema: z.toJSONSchema(entry.options, {
      io: "input",
      unrepresentable: "any",
    }) as AnyJsonObject,
    exampleOptions: structuredClone(entry.exampleOptions) as AnyJsonValue,
    trigger: libraryBuildTrigger(build),
    openable: bundle.ok,
    unavailableReason: bundle.ok ? null : bundle.reason,
    bundle: bundle.ok ? bundle.bundle : null,
  };
};

/** `GET /projects/:projectId/library`: every library entry, for anyone who can read the project's pipelines. */
export const listLibraryEntries = async (
  projectId: UuidV7,
  {
    userAuthz,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<LibraryEntryContract[]> => {
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
    dbExecutor,
  });
  return libraryCatalog.map(libraryEntryToContract);
};
