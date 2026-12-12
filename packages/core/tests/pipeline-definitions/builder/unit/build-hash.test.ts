import { describe, expect } from "bun:test";
import {
  buildHash,
  type BuildHashItem,
} from "@/pipeline-definitions/builder/domain/build-hash";
import { concurrentTest } from "tests/utils";

const items: BuildHashItem[] = [
  { kind: "step", key: "bug-repro-reproduce", contentHash: "a1" },
  { kind: "step", key: "bug-repro-triage", contentHash: "b2" },
  { kind: "pipeline", key: "bug-repro", contentHash: "c3" },
  { kind: "automation", key: "bug-repro", contentHash: "d4" },
];

describe("build hash", () => {
  concurrentTest("is a sha256 hex digest", () => {
    expect(buildHash(items)).toMatch(/^[0-9a-f]{64}$/);
  });

  concurrentTest("doesn't depend on the items' order", () => {
    expect(buildHash([...items].reverse())).toBe(buildHash(items));
    expect(
      buildHash([items[2], items[0], items[3], items[1]] as BuildHashItem[]),
    ).toBe(buildHash(items));
  });

  concurrentTest("changes when any item's content changes", () => {
    const original = buildHash(items);
    for (let index = 0; index < items.length; index += 1) {
      const changed = items.map((item, at) =>
        at === index ? { ...item, contentHash: `${item.contentHash}x` } : item,
      );
      expect(buildHash(changed)).not.toBe(original);
    }
  });

  concurrentTest("changes when an item's key or kind changes", () => {
    const original = buildHash(items);
    expect(
      buildHash(
        items.map((item, at) => (at === 0 ? { ...item, key: "other" } : item)),
      ),
    ).not.toBe(original);
    expect(
      buildHash(
        items.map((item, at) =>
          at === 3 ? { ...item, kind: "pipeline" as const } : item,
        ),
      ),
    ).not.toBe(original);
  });

  concurrentTest("changes when an item is added or removed", () => {
    expect(buildHash(items.slice(1))).not.toBe(buildHash(items));
    expect(buildHash([])).not.toBe(buildHash(items));
  });
});
