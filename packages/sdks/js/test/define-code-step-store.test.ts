import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";
import {
  codeStep,
  createFakeStore,
  defineStep,
  Features,
  failStep,
  StoreError,
  type CodeStepContext,
  type FeatureGrants,
  type StoreEntry,
  type StoreReader,
  type StoreWriter,
} from "../src/definitions/steps";

const digestFeatures = [
  Features.store.write({ namespace: "digest" }),
  Features.store.read({ namespace: "github.sync" }),
] as const;

describe("Features.store", () => {
  test("read and write carry a store grant on their namespace", () => {
    expect(Features.store.read({ namespace: "digest" })._grant).toEqual({
      resource: "store",
      action: "read",
      namespace: "digest",
    });
    expect(Features.store.write({ namespace: "a.b:c-d_e" })._grant).toEqual({
      resource: "store",
      action: "write",
      namespace: "a.b:c-d_e",
    });
  });

  test("rejects an invalid namespace", () => {
    expect(() => Features.store.read({ namespace: "Not Valid" })).toThrow(
      "a namespace is 1–100 characters",
    );
    expect(() => Features.store.write({ namespace: "" })).toThrow();
  });
});

describe("codeStep with store features", () => {
  test("pushes one grant per namespace; write covers read", () => {
    const step = codeStep({
      key: "digest",
      name: "Digest",
      features: [
        Features.store.read({ namespace: "digest" }),
        Features.store.write({ namespace: "digest" }),
        Features.store.read({ namespace: "github.sync" }),
      ],
      fn: () => ({}),
    });
    expect(step.grants).toEqual([
      { resource: "store", action: "write", namespace: "digest" },
      { resource: "store", action: "read", namespace: "github.sync" },
    ]);
  });

  test("keeps store grants beside work item grants", () => {
    const step = codeStep({
      key: "mixed",
      name: "Mixed",
      features: [
        Features.workItems.read({ scope: "project" }),
        Features.store.write({ namespace: "digest" }),
      ],
      fn: () => ({}),
    });
    expect(step.grants).toEqual([
      { resource: "workItem", action: "read", scope: "project" },
      { resource: "store", action: "write", namespace: "digest" },
    ]);
  });

  test("rejects the same store grant twice", () => {
    expect(() =>
      codeStep({
        key: "repeat",
        name: "Repeat",
        features: [
          Features.store.read({ namespace: "digest" }),
          Features.store.read({ namespace: "digest" }),
        ],
        fn: () => ({}),
      }),
    ).toThrow("more than one Features.store.read");
  });

  test("defineStep rejects store grants", () => {
    expect(() =>
      defineStep({
        key: "agent",
        name: "Agent",
        agentPrompt: "Do it.",
        features: [Features.store.read({ namespace: "digest" })],
      }),
    ).toThrow("is for code steps only");
  });

  test("the entrypoint adds store to the runner's context", async () => {
    let seen: unknown;
    const step = codeStep({
      key: "peek",
      name: "Peek",
      features: [Features.store.write({ namespace: "digest" })],
      fn: (_input, context) => {
        seen = context;
        return {};
      },
    });
    await step.entrypoint?.fn(undefined, {
      artifactsDir: "/tmp",
      fail: failStep,
    });
    expect(Object.keys((seen as { store: object }).store).sort()).toEqual([
      "apply",
      "delete",
      "get",
      "list",
      "ns",
      "set",
    ]);
  });

  test("outside a run, a store call throws STORE_UNAVAILABLE", async () => {
    let caught: unknown;
    const step = codeStep({
      key: "outside",
      name: "Outside",
      features: [Features.store.read({ namespace: "digest" })],
      fn: async (_input, { store }) => {
        try {
          await store.get("k");
        } catch (error) {
          caught = error;
        }
        return {};
      },
    });
    await step.entrypoint?.fn(undefined, {
      artifactsDir: "/tmp",
      fail: failStep,
    });
    expect(caught).toBeInstanceOf(StoreError);
    expect((caught as StoreError).code).toBe("STORE_UNAVAILABLE");
  });
});

describe("context.store types", () => {
  test("one namespace: methods on the client, writes only with write", () => {
    codeStep({
      key: "write-one",
      name: "Write one",
      features: [Features.store.write({ namespace: "digest" })],
      fn: (_input, { store }) => {
        expectTypeOf(store.get).toEqualTypeOf<StoreWriter["get"]>();
        expectTypeOf(store.set).toEqualTypeOf<StoreWriter["set"]>();
        expectTypeOf(store.apply).toEqualTypeOf<StoreWriter["apply"]>();
        expectTypeOf(store.ns("digest")).toEqualTypeOf<StoreWriter>();
        // @ts-expect-error only granted namespaces
        void store.ns("other");
        return {};
      },
    });

    codeStep({
      key: "read-one",
      name: "Read one",
      features: [Features.store.read({ namespace: "digest" })],
      fn: async (_input, { store }) => {
        expectTypeOf(await store.get("k")).toEqualTypeOf<StoreEntry | null>();
        expectTypeOf(store.ns("digest")).toEqualTypeOf<StoreReader>();
        // @ts-expect-error set needs a write grant
        void store.set;
        // @ts-expect-error delete needs a write grant
        void store.delete;
        // @ts-expect-error apply needs a write grant
        void store.apply;
        return {};
      },
    });
  });

  test("several namespaces: only ns, typed per namespace", () => {
    codeStep({
      key: "two",
      name: "Two",
      features: [...digestFeatures],
      fn: (_input, { store }) => {
        expectTypeOf(store.ns("digest")).toEqualTypeOf<StoreWriter>();
        expectTypeOf(store.ns("github.sync")).toEqualTypeOf<StoreReader>();
        // @ts-expect-error pick a namespace with ns
        void store.get;
        return {};
      },
    });
  });

  test("no store grant, no store", () => {
    codeStep({
      key: "none",
      name: "None",
      features: [Features.workItems.read({ scope: "project" })],
      fn: (_input, context) => {
        // @ts-expect-error no store grants, no store
        void context.store;
        return {};
      },
    });
  });

  test("a step's fn runs against the fake", async () => {
    type Context = CodeStepContext<
      Record<never, never>,
      never,
      FeatureGrants<typeof digestFeatures>
    >;
    const digest = async (_input: Record<string, never>, { store }: Context) => {
      const cursor = await store.ns("github.sync").get("cursor");
      const seen = await store.ns("digest").get("seen");
      const count = typeof seen?.value === "number" ? seen.value : 0;
      await store
        .ns("digest")
        .set("seen", count + 1, { ifVersion: seen?.version ?? 0 });
      return { cursor: cursor?.value ?? null, count: count + 1 };
    };
    codeStep({
      key: "digest",
      name: "Digest",
      features: [...digestFeatures],
      inputSchema: z.object({}).strict(),
      fn: digest,
    });

    const store = createFakeStore(digestFeatures, {
      entries: [{ namespace: "github.sync", key: "cursor", value: "c1" }],
    });
    const context: Context = { artifactsDir: "/tmp", fail: failStep, store };
    expect(await digest({}, context)).toEqual({ cursor: "c1", count: 1 });
    expect(await digest({}, context)).toEqual({ cursor: "c1", count: 2 });
  });
});
