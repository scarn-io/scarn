import type { SetupOwnerContract } from "@scarn/api/frontend-contracts";

/** Who owns a pipeline or automation (decision 29), as the Owner filter's `?owner=` value. */
export type OwnerFilter = "library" | "custom" | "git";

export const OWNER_FILTERS = ["library", "custom", "git"] as const;

export const OWNER_LABELS: Record<OwnerFilter, string> = {
  library: "From library",
  custom: "Custom",
  git: "In git",
};

export const parseOwnerFilter = (
  value: string | null | undefined,
): OwnerFilter | null =>
  OWNER_FILTERS.find((filter) => filter === value) ?? null;

export const ownerOf = (setup: SetupOwnerContract): OwnerFilter =>
  setup === null ? "git" : setup.kind;

export const matchesOwner = (
  setup: SetupOwnerContract,
  filter: OwnerFilter | null,
): boolean => filter === null || ownerOf(setup) === filter;
