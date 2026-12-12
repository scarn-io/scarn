import { z } from "zod";
import { anyJsonValueSchema } from "@scarn/core/common/contracts/json";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { setupDefinitionKinds } from "../domain/setup-entity";
import { installLibrarySetupResultSchema } from "./install-library-setup-contracts";
import { setupSchema } from "./setup-contracts";

export const setupActionInputSchema = z.object({
  projectId: uuidV7Schema,
  setupId: uuidV7Schema,
});

/** `POST /projects/:projectId/setups/:setupId/reconfigure`: rebuild with new options. */
export const reconfigureSetupBodySchema = z.object({
  /** The entry's options; checked against its options schema. */
  options: anyJsonValueSchema,
});

export const reconfigureSetupInputSchema = setupActionInputSchema.extend(
  reconfigureSetupBodySchema.shape,
);

const setupKeyRefSchema = z.object({
  definitionKind: z.enum(setupDefinitionKinds),
  key: z.string(),
});

/**
 * What Reconfigure or Upgrade left active: every step, the pipeline and the
 * automation the build returns (an unchanged one keeps its version), and
 * the owned keys the new build no longer returns, now archived.
 */
export const rebuildSetupResultSchema = installLibrarySetupResultSchema.extend({
  archived: z.array(setupKeyRefSchema),
});

/** What Uninstall archived: every key the setup still owned. */
export const uninstallSetupResultSchema = z.object({
  setup: setupSchema,
  archived: z.array(setupKeyRefSchema),
});

export type SetupActionInput = z.input<typeof setupActionInputSchema>;
export type ReconfigureSetupInput = z.input<typeof reconfigureSetupInputSchema>;
export type RebuildSetupResult = z.infer<typeof rebuildSetupResultSchema>;
export type UninstallSetupResult = z.infer<typeof uninstallSetupResultSchema>;
