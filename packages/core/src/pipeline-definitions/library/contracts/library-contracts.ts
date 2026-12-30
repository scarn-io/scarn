import { z } from "zod";
import { libraryEntryRef, type LibraryEntry } from "@scarn/sdk/library";
import {
  anyJsonObjectSchema,
  anyJsonValueSchema,
  type AnyJsonObject,
  type AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import { builderBundleSchema } from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import {
  defaultLibraryBuild,
  libraryBuildToBundle,
  libraryBuildTrigger,
} from "../domain/library-bundle";

/**
 * A library entry as the builder lists it (`GET /projects/:projectId/library`):
 * its copy, its options' JSON schema and example, and its default build (its
 * default options under its default base key) as a builder bundle, every
 * item with `base: null`. Entries the builder can't hold yet (code steps,
 * step environments or MCP servers, work-item automations) are listed with
 * `openable: false`, a `bundle` of null and the reason.
 */
export const libraryEntrySchema = z.object({
  /** `<publisher>/<key>`, what opening a builder session on it takes. */
  ref: z.string(),
  publisher: z.string(),
  key: z.string(),
  name: z.string(),
  pitch: z.string(),
  descriptionMarkdown: z.string(),
  tags: z.array(z.string()),
  defaultBaseKey: z.string(),
  /** The JSON schema of the options an install takes. */
  optionsSchema: anyJsonObjectSchema,
  exampleOptions: anyJsonValueSchema,
  /** What starts it, in words, e.g. "New issue labelled bug"; null when it can't be said briefly. */
  trigger: z.string().nullable(),
  openable: z.boolean(),
  /** Why the builder can't open it; null when it can. */
  unavailableReason: z.string().nullable(),
  bundle: builderBundleSchema.nullable(),
});

export const libraryEntryListSchema = z.array(libraryEntrySchema);

export type LibraryEntryContract = z.infer<typeof libraryEntrySchema>;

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
