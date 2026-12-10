import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import { storedChatConfigLayerV1Schema } from "@scarn/core/conversations/chat-config/contracts/chat-config-stored";
import type { ChatConfigLayer } from "@scarn/core/conversations/chat-config/domain/chat-config";
import { CURRENT_PROJECT_INTEGRATION_SCHEMA_VERSION } from "./project-integration-scope-stored";

/**
 * Read-side schemas for a Slack integration's `project_integrations.settings_json`,
 * one per `project_integrations.schema_version` (the table's one version
 * covers the scope and the settings).
 *
 * The settings are a chat config layer: an absent field is "Use project
 * default". They are read with the stored chat config layer schema, so the
 * same rules apply: structural only, unknown keys stripped, a
 * `gitCredentials` this code doesn't know reads as absent. Issue-tracker
 * kinds store none.
 *
 * A breaking change adds a new version, a stored schema for it, a
 * `vN → vN+1` converter and a fixture under
 * `tests/integrations/project-integration/fixtures/`. See
 * `docs/persistence/json-columns.md`.
 */
export const storedSlackIntegrationSettingsV1Schema =
  storedChatConfigLayerV1Schema;

/** The settings column of a Slack `project_integrations` row, as read. */
export type StoredSlackIntegrationSettingsColumns = { settingsJson: unknown };

/** Reads a Slack integration's `settings_json` at `schemaVersion`. */
export const readStoredSlackIntegrationSettings = createStoredReader<
  StoredSlackIntegrationSettingsColumns,
  ChatConfigLayer,
  1
>({
  current: CURRENT_PROJECT_INTEGRATION_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedSlackIntegrationSettingsV1Schema.safeParse(columns.settingsJson),
  },
});
