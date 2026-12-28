import type { ProjectConnector } from "../src/lib/connections-key";

/** Project connector list entries (ADR 0041) for the `scarn connections` tests. */

export const method = (
  overrides: Partial<ProjectConnector["auth"][number]>,
): ProjectConnector["auth"][number] => ({
  id: "oauth",
  type: "oauth",
  label: null,
  fields: [],
  available: true,
  unavailableReason: null,
  unavailableMessage: null,
  ...overrides,
});

export const connector = (
  overrides: Partial<ProjectConnector>,
): ProjectConnector => ({
  id: "acme",
  source: "project",
  orphaned: false,
  label: "Acme",
  description: "Acme's tools.",
  options: [],
  auth: [method({})],
  signsIn: true,
  isSetOnEachMachine: false,
  oauthStartable: true,
  connection: null,
  machineOverrides: 0,
  ...overrides,
});
