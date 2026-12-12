import { CoreError } from "@scarn/core/lib/errors";
import type { SetupEntity } from "./setup-entity";

type SetupRef = Pick<SetupEntity, "id" | "key" | "kind" | "state" | "archivedAt">;

const setupMeta = (setup: SetupRef) => ({
  id: setup.id,
  key: setup.key,
  kind: setup.kind,
  state: setup.state,
});

/**
 * A graduated or uninstalled setup owns no definitions, so it has no code to
 * show: git, or nothing, holds them now.
 */
export class SetupNothingToRenderError extends CoreError {
  constructor(setup: SetupRef) {
    const why =
      setup.archivedAt !== null
        ? "it is uninstalled"
        : "it is graduated: a push took over all of its definitions";
    super({
      code: "SETUP_NOTHING_TO_RENDER",
      message: `Setup ${setup.key} has no code to show: ${why}.`,
      status: 409,
      meta: { setup: setupMeta(setup) },
    });
  }
}

/** The setup's definitions can't be written as SDK code. */
export class SetupNotRenderableError extends CoreError {
  constructor(setup: SetupRef, reason: string) {
    super({
      code: "SETUP_NOT_RENDERABLE",
      message: `Setup ${setup.key} can't be shown as code: ${reason}`,
      status: 422,
      meta: { setup: setupMeta(setup), reason },
    });
  }
}
