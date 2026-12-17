import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { ManagedConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import type { UseKeyInput } from "@/connections/managed-mcp-connection/entities/managed-connection-entity-base";
import type { CoreError } from "@/lib/errors";
import { concurrentTest } from "tests/utils";

const NOTION_CONNECTION = managedConnectionDefinitionFromPreset("notion");
const T0 = new Date("2026-12-15T10:00:00.000Z");
const T1 = new Date("2026-12-15T10:01:00.000Z");
const projectId = createUuidV7();
const alice = createUuidV7();

const keyInput = (overrides: Partial<UseKeyInput> = {}): UseKeyInput => ({
  method: "token",
  optionChoices: {},
  keyFields: { token: { project: "NOTION_TOKEN" } },
  server: NOTION_CONNECTION.server,
  savedByUserId: alice,
  now: T1,
  ...overrides,
});

const newConnection = () =>
  ManagedConnectionEntity.create({ ...NOTION_CONNECTION, projectId, now: T0 });

const expectStateConflict = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    expect((error as CoreError).code).toBe("MANAGED_CONNECTION_STATE_CONFLICT");
    return;
  }
  throw new Error("Expected a state conflict");
};

describe("ManagedConnectionEntity key connections", () => {
  concurrentTest(
    "saving a key makes a disconnected connection ready with no grant",
    () => {
      const ready = newConnection().useKey(keyInput());

      expect(ready.state).toBe("ready");
      expect(ready.isKeyConnection).toBe(true);
      expect(ready.method).toBe("token");
      expect(ready.keyFields).toEqual({ token: { project: "NOTION_TOKEN" } });
      expect(ready.servingGrantId).toBeNull();
      expect(ready.generation).toBe(1);
    },
  );

  concurrentTest("saving again replaces the key and bumps generation", () => {
    const first = newConnection().useKey(keyInput());
    const second = first.useKey(
      keyInput({
        method: "keys",
        keyFields: {
          apiKey: { project: "A" },
          appKey: { project: "B" },
        },
      }),
    );

    expect(second.state).toBe("ready");
    expect(second.method).toBe("keys");
    expect(second.generation).toBe(first.generation + 1);
  });

  concurrentTest(
    "a missing secret requires a reconnect, which a re-save clears",
    () => {
      const ready = newConnection().useKey(keyInput());
      const broken = ready.requireReconnect("secret_missing", T1);

      expect(broken.state).toBe("reconnect_required");
      expect(broken.generation).toBe(ready.generation);
      expect(broken.keyFields).toEqual(ready.keyFields);

      const restored = broken.useKey(keyInput());
      expect(restored.state).toBe("ready");
      expect(restored.generation).toBe(ready.generation + 1);
    },
  );

  concurrentTest("OAuth transitions are refused on a key connection", () => {
    const ready = newConnection().useKey(keyInput());

    expectStateConflict(() => ready.startReconnect(T1));
    expectStateConflict(() =>
      ready.requireReconnect("secret_missing", T1).startReconnect(T1),
    );
  });

  concurrentTest(
    "disconnecting clears the key and the method returns to oauth",
    () => {
      const disconnected = newConnection().useKey(keyInput()).disconnect(T1);

      expect(disconnected.state).toBe("disconnected");
      expect(disconnected.isKeyConnection).toBe(false);
      expect(disconnected.method).toBe("oauth");
    },
  );

  concurrentTest("a connection mid-OAuth can't switch to a key", () => {
    expectStateConflict(() =>
      newConnection().startConnect(T0).useKey(keyInput()),
    );
  });
});
