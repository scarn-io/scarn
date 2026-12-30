import { CoreError } from "@scarn/core/lib/errors";
import type { SetupEntity } from "./setup-entity";
import type { SetupDefinitionKind } from "../contracts/setup-terms";

/**
 * A direct write to a definition a setup owns (setups-and-library decision
 * 19). Only the setup's own actions and a builder session's Save change
 * what it runs; nothing is written.
 */
export class DefinitionOwnedBySetupError extends CoreError {
  constructor(
    definitionKind: SetupDefinitionKind,
    key: string,
    setup: Pick<SetupEntity, "id" | "key" | "kind">,
  ) {
    super({
      code: "DEFINITION_OWNED_BY_SETUP",
      message: `${definitionKind} ${key} belongs to setup ${setup.key}. Change it through the setup instead.`,
      status: 409,
      meta: {
        definitionKind,
        key,
        setup: { id: setup.id, key: setup.key, kind: setup.kind },
      },
    });
  }
}

/**
 * A builder session's Save can't change the session's setup: it is a
 * library setup, which only its own actions change.
 */
export class SetupNotCustomError extends CoreError {
  constructor(setup: Pick<SetupEntity, "id" | "key" | "kind">) {
    super({
      code: "SETUP_NOT_CUSTOM",
      message: `This chat belongs to library setup ${setup.key}, which a builder Save can't change.`,
      status: 409,
      meta: { setup: { id: setup.id, key: setup.key, kind: setup.kind } },
    });
  }
}
