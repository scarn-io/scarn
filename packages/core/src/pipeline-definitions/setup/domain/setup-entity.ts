import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import { CoreValidationError } from "@scarn/core/lib/errors";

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

/** A key a setup owns or owned; `ownedUntil` is set when a push took it over. */
export type SetupKey = {
  setupId: UuidV7;
  definitionKind: SetupDefinitionKind;
  key: string;
  ownedSince: Date;
  ownedUntil: Date | null;
};

/** The wide row shape both variants persist as; only the repo uses it. */
export type SetupRowProps = {
  id: UuidV7;
  projectId: UuidV7;
  kind: "library" | "custom";
  key: string;
  entryRef: string | null;
  versionSpec: string | null;
  resolvedVersion: string | null;
  options: AnyJsonValue | undefined;
  conversationId: UuidV7 | null;
  state: SetupState;
  createdByUserId: UuidV7 | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type SetupBaseProps = {
  id: UuidV7;
  projectId: UuidV7;
  key: string;
  conversationId: UuidV7 | null;
  state: SetupState;
  createdByUserId: UuidV7 | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const requireKey = (key: string): string => {
  const trimmed = key.trim();
  if (!trimmed) {
    throw new CoreValidationError("Setup key is required", "SETUP_KEY_REQUIRED");
  }
  return trimmed;
};

abstract class SetupEntityBase {
  public readonly id: UuidV7;
  public readonly projectId: UuidV7;
  public readonly key: string;
  public readonly conversationId: UuidV7 | null;
  public readonly state: SetupState;
  public readonly createdByUserId: UuidV7 | null;
  public readonly archivedAt: Date | null;
  public readonly createdAt: Date;
  public readonly updatedAt: Date;

  protected constructor(props: SetupBaseProps) {
    this.id = parseUuidV7(props.id);
    this.projectId = parseUuidV7(props.projectId);
    this.key = props.key;
    this.conversationId = props.conversationId;
    this.state = props.state;
    this.createdByUserId = props.createdByUserId;
    this.archivedAt = props.archivedAt;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
  }

  get isLive(): boolean {
    return this.archivedAt === null;
  }

  protected baseProps(): SetupBaseProps {
    return {
      id: this.id,
      projectId: this.projectId,
      key: this.key,
      conversationId: this.conversationId,
      state: this.state,
      createdByUserId: this.createdByUserId,
      archivedAt: this.archivedAt,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  abstract toRow(): SetupRowProps;
}

type LibrarySetupProps = SetupBaseProps & {
  entryRef: string;
  versionSpec: string;
  resolvedVersion: string;
  options: AnyJsonValue;
};

/** What a library setup was built from: its base key, entry, version and options. */
export type LibrarySetupInputs = {
  key: string;
  entryRef: string;
  versionSpec: string;
  resolvedVersion: string;
  options: AnyJsonValue;
};

/** A setup installed from a library entry, rebuilt from its options. */
export class LibrarySetupEntity extends SetupEntityBase {
  public readonly kind = "library" as const;
  /** `<publisher>/<entry>`, e.g. `scarn/jira-import`. */
  public readonly entryRef: string;
  public readonly versionSpec: string;
  public readonly resolvedVersion: string;
  public readonly options: AnyJsonValue;

  private constructor(props: LibrarySetupProps) {
    super(props);
    this.entryRef = props.entryRef;
    this.versionSpec = props.versionSpec;
    this.resolvedVersion = props.resolvedVersion;
    this.options = props.options;
  }

  static create(input: {
    id?: UuidV7;
    projectId: UuidV7;
    key: string;
    entryRef: string;
    versionSpec: string;
    resolvedVersion: string;
    options: AnyJsonValue;
    conversationId?: UuidV7 | null;
    createdByUserId: UuidV7 | null;
    now: Date;
  }): LibrarySetupEntity {
    return new LibrarySetupEntity({
      id: input.id ?? createUuidV7(),
      projectId: input.projectId,
      key: requireKey(input.key),
      entryRef: input.entryRef,
      versionSpec: input.versionSpec,
      resolvedVersion: input.resolvedVersion,
      options: input.options,
      conversationId: input.conversationId ?? null,
      state: "active",
      createdByUserId: input.createdByUserId,
      archivedAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    });
  }

  static rehydrate(props: LibrarySetupProps): LibrarySetupEntity {
    return new LibrarySetupEntity(props);
  }

  archive(now: Date): LibrarySetupEntity {
    return new LibrarySetupEntity({
      ...this.props(),
      archivedAt: now,
      updatedAt: now,
    });
  }

  withState(state: SetupState, now: Date): LibrarySetupEntity {
    return new LibrarySetupEntity({ ...this.props(), state, updatedAt: now });
  }

  /** Records the inputs a Save of its builder session installed it with. */
  withInputs(inputs: LibrarySetupInputs, now: Date): LibrarySetupEntity {
    return new LibrarySetupEntity({
      ...this.props(),
      ...inputs,
      key: requireKey(inputs.key),
      updatedAt: now,
    });
  }

  /**
   * The custom setup it becomes once its builder session saves drafts that
   * aren't a build of the entry (decision 34): the entry and version stay
   * as what it was forked from.
   */
  asCustom(now: Date): CustomSetupEntity {
    return CustomSetupEntity.rehydrate({
      ...this.baseProps(),
      entryRef: this.entryRef,
      resolvedVersion: this.resolvedVersion,
      updatedAt: now,
    });
  }

  private props(): LibrarySetupProps {
    return {
      ...this.baseProps(),
      entryRef: this.entryRef,
      versionSpec: this.versionSpec,
      resolvedVersion: this.resolvedVersion,
      options: this.options,
    };
  }

  toRow(): SetupRowProps {
    return { ...this.props(), kind: this.kind };
  }
}

type CustomSetupProps = SetupBaseProps & {
  entryRef: string | null;
  resolvedVersion: string | null;
};

/**
 * A setup whose definitions are its active versions, saved by a builder
 * session. A customized library setup keeps `entryRef` and
 * `resolvedVersion` as what it was forked from (decision 24).
 */
export class CustomSetupEntity extends SetupEntityBase {
  public readonly kind = "custom" as const;
  /** The library entry it was forked from; null when built from scratch. */
  public readonly entryRef: string | null;
  public readonly resolvedVersion: string | null;

  private constructor(props: CustomSetupProps) {
    super(props);
    this.entryRef = props.entryRef;
    this.resolvedVersion = props.resolvedVersion;
  }

  static create(input: {
    id?: UuidV7;
    projectId: UuidV7;
    key: string;
    conversationId: UuidV7 | null;
    /** The library entry and version it was forked from, if any. */
    forkedFrom?: { entryRef: string; resolvedVersion: string } | null;
    createdByUserId: UuidV7 | null;
    now: Date;
  }): CustomSetupEntity {
    return new CustomSetupEntity({
      id: input.id ?? createUuidV7(),
      projectId: input.projectId,
      key: requireKey(input.key),
      entryRef: input.forkedFrom?.entryRef ?? null,
      resolvedVersion: input.forkedFrom?.resolvedVersion ?? null,
      conversationId: input.conversationId,
      state: "active",
      createdByUserId: input.createdByUserId,
      archivedAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    });
  }

  static rehydrate(props: CustomSetupProps): CustomSetupEntity {
    return new CustomSetupEntity(props);
  }

  archive(now: Date): CustomSetupEntity {
    return new CustomSetupEntity({
      ...this.props(),
      archivedAt: now,
      updatedAt: now,
    });
  }

  withState(state: SetupState, now: Date): CustomSetupEntity {
    return new CustomSetupEntity({ ...this.props(), state, updatedAt: now });
  }

  /** Records that a Save changed it. */
  touch(now: Date): CustomSetupEntity {
    return new CustomSetupEntity({ ...this.props(), updatedAt: now });
  }

  /**
   * The library setup it becomes once its builder session saves drafts that
   * are exactly a pick's build again (decision 33).
   */
  asLibrary(inputs: LibrarySetupInputs, now: Date): LibrarySetupEntity {
    return LibrarySetupEntity.rehydrate({
      ...this.baseProps(),
      ...inputs,
      key: requireKey(inputs.key),
      updatedAt: now,
    });
  }

  private props(): CustomSetupProps {
    return {
      ...this.baseProps(),
      entryRef: this.entryRef,
      resolvedVersion: this.resolvedVersion,
    };
  }

  toRow(): SetupRowProps {
    return {
      ...this.props(),
      kind: this.kind,
      versionSpec: null,
      options: undefined,
    };
  }
}

export type SetupEntity = LibrarySetupEntity | CustomSetupEntity;

/**
 * Builds the right variant from a stored row. A library row missing its
 * entry fields is a persistence fault the repo reports.
 */
export const rehydrateSetup = (
  row: SetupRowProps,
): SetupEntity | { unreadable: string } => {
  const base: SetupBaseProps = {
    id: row.id,
    projectId: row.projectId,
    key: row.key,
    conversationId: row.conversationId,
    state: row.state,
    createdByUserId: row.createdByUserId,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.kind === "custom") {
    return CustomSetupEntity.rehydrate({
      ...base,
      entryRef: row.entryRef,
      resolvedVersion: row.resolvedVersion,
    });
  }
  if (
    row.entryRef === null ||
    row.versionSpec === null ||
    row.resolvedVersion === null ||
    row.options === undefined
  ) {
    return {
      unreadable:
        "library setup is missing entry_ref, version_spec, resolved_version or options",
    };
  }
  return LibrarySetupEntity.rehydrate({
    ...base,
    entryRef: row.entryRef,
    versionSpec: row.versionSpec,
    resolvedVersion: row.resolvedVersion,
    options: row.options,
  });
};
