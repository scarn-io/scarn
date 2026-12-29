/** The mutable accumulator one run of `collectDefinitionsFromDirectory` folds every file into. */
import type { StepDefinitionSpec } from "../steps";
import type { CollectedEnvironmentEntry } from "./collect-environments";
import type { ConcurrencyGroupEntries } from "./collect-concurrency-groups";
import type { ConnectorEntries } from "./collect-connectors";

export type RegisteredCodeStep = {
  readonly fn: unknown;
  readonly sourceFile: string;
};

/**
 * The local steps one file's default-exported pipeline uses, merged into the
 * collection once every file's exports are in.
 */
export type ReferencedSteps = {
  /** The pipeline file, relative to the collected directory. */
  readonly sourceFile: string;
  readonly pipelineKey: string;
  readonly steps: readonly StepDefinitionSpec[];
};

/** Mutable accumulator shared by every file of one collection run. */
export type CollectionState = {
  readonly stepMap: Map<string, StepDefinitionSpec>;
  /** Where each `stepMap` entry came from, for conflict messages. */
  readonly stepSites: Map<string, string>;
  /** The file each `stepMap` entry came from, relative to the collected directory. */
  readonly stepFiles: Map<string, string>;
  /** Every exported step handle or spec, by identity. */
  readonly exportedSteps: Set<StepDefinitionSpec>;
  readonly codeSteps: Map<string, RegisteredCodeStep>;
  readonly environments: Map<string, CollectedEnvironmentEntry>;
  readonly concurrencyGroups: ConcurrencyGroupEntries;
  readonly connectors: ConnectorEntries;
  readonly referenced: ReferencedSteps[];
};

export function createCollectionState(): CollectionState {
  return {
    stepMap: new Map(),
    stepSites: new Map(),
    stepFiles: new Map(),
    exportedSteps: new Set(),
    codeSteps: new Map(),
    environments: new Map(),
    concurrencyGroups: new Map(),
    connectors: new Map(),
    referenced: [],
  };
}

export function stepMapKey(spec: StepDefinitionSpec): string {
  return spec.key;
}
