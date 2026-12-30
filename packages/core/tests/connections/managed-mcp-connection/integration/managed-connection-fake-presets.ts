import { DrizzleAuthSessionRepo } from "@scarn/identity";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type {
  ManagedConnectionPreset,
  ManagedConnectionPresets,
} from "@/connections/managed-mcp-connection/application/managed-connection-preset";
import { startManagedConnection } from "@/connections/managed-mcp-connection/application/start-managed-connection";
import type { ManagedConnectionDefinition } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import {
  currentPresetKey,
  managedConnectionPresetCatalog,
  requireManagedConnectionPreset,
} from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import type { AppContext } from "@/lib/di";
import type { FakeMcpConfidentialClient } from "tests/connections/support/fake-mcp-clients";
import { InMemoryConfidentialClients } from "tests/connections/support/in-memory-confidential-clients";
import type { ProjectSecretsTestUser } from "tests/secrets/secret/integration/project-secret-test-support";

/** The harness catalog's extra preset, pointing at the loopback fake. */
export const FAKE_PRESET_KEY = "fake-docs";

type FakeServer = {
  resource: string;
  origin: string;
  /** Preset fields to lay over the catalog's, beside its server. */
  overrides?: Partial<Pick<ManagedConnectionPreset, "tokenEndpointAuthMethod">>;
};

/**
 * The core catalog plus {@link FAKE_PRESET_KEY}: the fake with Notion's
 * identity parser and `iss` rule, and no removal URL. Each catalog preset
 * named in `presetFakes` keeps its behaviour but points at that fake.
 */
export const presetsWithFake = (
  fake: FakeServer,
  presetFakes: Readonly<Record<string, FakeServer>> = {},
): ManagedConnectionPresets => {
  const fakePreset: ManagedConnectionPreset = {
    label: "Fake Docs",
    resource: fake.resource,
    issuerOrigin: fake.origin,
    clientRegistration: "cimd",
    parseIdentity: requireManagedConnectionPreset("notion").parseIdentity,
    requireIssParameter: true,
    revokeReplacedGrants: false,
  };
  const pointedAt = (
    key: string,
    preset: ManagedConnectionPreset,
  ): ManagedConnectionPreset => {
    const pointed = presetFakes[key];
    return pointed
      ? {
          ...preset,
          ...pointed.overrides,
          resource: pointed.resource,
          issuerOrigin: pointed.origin,
        }
      : preset;
  };
  const resolve: ManagedConnectionPresets["resolve"] = (key, choices = {}) => {
    if (key === FAKE_PRESET_KEY) {
      return { status: "ok", preset: fakePreset, optionChoices: {} };
    }
    const resolved = managedConnectionPresetCatalog.resolve(key, choices);
    return resolved.status === "ok"
      ? { ...resolved, preset: pointedAt(key, resolved.preset) }
      : resolved;
  };
  return {
    resolve,
    get: (key, choices = {}) => {
      if (key === FAKE_PRESET_KEY) return fakePreset;
      const preset = managedConnectionPresetCatalog.get(key, choices);
      return preset === null ? null : pointedAt(currentPresetKey(key), preset);
    },
    list: () => [
      ...managedConnectionPresetCatalog
        .list()
        .map(({ key, preset }) => ({ key, preset: pointedAt(key, preset) })),
      { key: FAKE_PRESET_KEY, preset: fakePreset },
    ],
  };
};

/** A harness fake's confidential client, and whether the operator has set it. */
export type HarnessConfidentialClient = FakeMcpConfidentialClient & {
  operatorSetsClient?: boolean;
};

/**
 * {@link presetsWithFake}, with the catalog's `github-mcp` preset also pointed at
 * the fake when it runs with a confidential `client` (a basic-auth client
 * drops the preset's own auth method, so the one metadata advertises is
 * used), and the operator's confidential clients: `client` under GitHub's client key `github` unless
 * `operatorSetsClient` is false.
 */
export const confidentialPresetsWithFake = (
  fake: FakeServer,
  presetFakes: Readonly<Record<string, FakeServer>> = {},
  client: HarnessConfidentialClient | undefined,
) => {
  const github: FakeServer = {
    resource: fake.resource,
    origin: fake.origin,
    ...(client?.authMethod === "client_secret_basic"
      ? { overrides: { tokenEndpointAuthMethod: undefined } }
      : {}),
  };
  return {
    presets: presetsWithFake(fake, {
      ...presetFakes,
      ...(client === undefined ? {} : { "github-mcp": github }),
    }),
    confidentialClients: new InMemoryConfidentialClients(
      client === undefined || client.operatorSetsClient === false
        ? {}
        : { github: client },
    ),
  };
};

/**
 * Starts a connect from `definition` as `user`'s browser session. The route
 * only creates connections from presets, so connections without one start
 * through the use case.
 */
export const startConnectionFromDefinition = async (
  appContext: AppContext,
  user: ProjectSecretsTestUser,
  projectId: UuidV7,
  definition: ManagedConnectionDefinition,
) => {
  const session = await new DrizzleAuthSessionRepo().loadByToken(
    user.sessionToken,
  );
  if (!session) {
    throw new Error("expected the user's session");
  }
  return await startManagedConnection(
    {
      projectId,
      definition,
      binding: { kind: "browser", sessionId: session.id },
    },
    {
      ...appContext,
      userAuthz: appContext.createUserAuthorizationService(
        parseUuidV7(user.userId),
      ),
    },
  );
};
