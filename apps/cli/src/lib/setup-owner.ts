/**
 * Who owns a definition (setups-and-library decision 30): `git` when no setup
 * does, `setup:<key>` for a setup from the library, and `setup:<key> (custom)`
 * for a custom one.
 */
export function formatSetupOwner(
  setup: { key: string; kind: "library" | "custom" } | null | undefined,
): string {
  if (!setup) return "git";
  return setup.kind === "custom"
    ? `setup:${setup.key} (custom)`
    : `setup:${setup.key}`;
}
