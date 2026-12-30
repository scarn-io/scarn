/**
 * A setup: the definitions that one library entry install (`library`) or
 * one builder session's Save (`custom`) owns and manages together
 * (setups-and-library decision 15). `key` is the base key, unique per
 * project among live setups. Uninstall archives it (`archivedAt`).
 *
 * `state` is `active` until a push takes over one of its keys, then
 * `graduating`, and `graduated` once it owns none (decision 18).
 *
 * The keys it owns, now and before, are {@link SetupKey}s, kept by the
 * repo next to the setup.
 */

export const setupStates = ["active", "graduating", "graduated"] as const;

export type SetupState = (typeof setupStates)[number];

export const setupDefinitionKinds = ["step", "pipeline", "automation"] as const;

export type SetupDefinitionKind = (typeof setupDefinitionKinds)[number];
