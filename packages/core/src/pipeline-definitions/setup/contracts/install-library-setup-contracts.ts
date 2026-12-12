import { z } from "zod";
import { anyJsonValueSchema } from "@scarn/core/common/contracts/json";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { setupSchema } from "./setup-contracts";

/** `POST /projects/:projectId/setups`: install a library entry. */
export const installLibrarySetupBodySchema = z.object({
  /** `<publisher>/<key>`, e.g. `scarn/bug-repro`. */
  entryRef: z.string().trim().min(1),
  /** The entry's options; checked against its options schema. */
  options: anyJsonValueSchema,
  /** Defaults to the entry's `defaultBaseKey`. */
  baseKey: z.string().trim().min(1).optional(),
});

export const installLibrarySetupInputSchema =
  installLibrarySetupBodySchema.extend({ projectId: uuidV7Schema });

const installedVersionShape = {
  id: uuidV7Schema,
  key: z.string(),
  versionId: uuidV7Schema,
  version: z.number().int().positive(),
};

/** The setup an install created and the versions it wrote, all active. */
export const installLibrarySetupResultSchema = z.object({
  setup: setupSchema,
  steps: z.array(
    z.object({
      key: z.string(),
      id: uuidV7Schema,
      version: z.number().int().positive(),
    }),
  ),
  pipeline: z.object(installedVersionShape).nullable(),
  automation: z
    .object({ ...installedVersionShape, enabled: z.boolean() })
    .nullable(),
});

export type InstallLibrarySetupInput = z.input<
  typeof installLibrarySetupInputSchema
>;
export type InstallLibrarySetupResult = z.infer<
  typeof installLibrarySetupResultSchema
>;
