/**
 * The library cache against a fake registry serving locally packed
 * tarballs: it checks integrity before writing anything, installs without
 * running package scripts, reuses a complete version folder, keeps versions
 * apart, and refuses specs that aren't exact registry versions.
 */
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createLibraryCache,
  LIBRARY_CACHE_MARKER,
  libraryCacheDirName,
  PackageIntegrityError,
  UnsupportedPackageEntrypointError,
} from "../../../../src/work/library-cache/library-cache";
import {
  fakeFetcher,
  FIXTURE_PACKAGE,
  packageEntrypoint,
  packFixturePackage,
} from "../helpers/fixture-package";

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

describe("library cache", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "scarn-library-cache-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("names a scoped package's folder without a slash", () => {
    expect(libraryCacheDirName("@scarn/sdk", "0.14.2")).toBe(
      "@scarn+sdk@0.14.2",
    );
  });

  test("installs, marks and reuses a version without running its scripts", async () => {
    const marker = path.join(root, "postinstall-ran");
    const tarball = await packFixturePackage("1.0.0", {
      postinstallMarker: marker,
    });
    const fetcher = fakeFetcher([tarball]);
    const cache = createLibraryCache({ root, fetcher });

    const first = await cache.install(packageEntrypoint(tarball));
    const second = await cache.install(packageEntrypoint(tarball));

    expect(path.basename(first.dir)).toBe(
      libraryCacheDirName(FIXTURE_PACKAGE, "1.0.0"),
    );
    expect(first.modulePath.endsWith(path.join("lib", "steps.mjs"))).toBe(true);
    expect(second).toEqual(first);
    expect(fetcher.fetched).toEqual([`${FIXTURE_PACKAGE}@1.0.0`]);
    expect(await exists(path.join(first.dir, LIBRARY_CACHE_MARKER))).toBe(true);
    expect(await exists(marker)).toBe(false);
  });

  test("an integrity mismatch fails before anything is written", async () => {
    const tarball = await packFixturePackage("1.0.0");
    const other = await packFixturePackage("9.9.9");
    const cache = createLibraryCache({ root, fetcher: fakeFetcher([tarball]) });

    let failure: unknown;
    try {
      await cache.install(
        packageEntrypoint(tarball, { integrity: other.integrity }),
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(PackageIntegrityError);
    expect(await readdir(root)).toEqual([]);
  });

  test("refuses a cached folder whose marker names another integrity", async () => {
    const tarball = await packFixturePackage("1.0.0");
    const other = await packFixturePackage("1.0.0-other");
    const cache = createLibraryCache({ root, fetcher: fakeFetcher([tarball]) });
    await cache.install(packageEntrypoint(tarball));

    await expect(
      cache.install(packageEntrypoint(tarball, { integrity: other.integrity })),
    ).rejects.toBeInstanceOf(PackageIntegrityError);
  });

  test("two versions install side by side", async () => {
    const v1 = await packFixturePackage("1.0.0");
    const v2 = await packFixturePackage("2.0.0");
    const cache = createLibraryCache({ root, fetcher: fakeFetcher([v1, v2]) });

    const [one, two] = await Promise.all([
      cache.install(packageEntrypoint(v1)),
      cache.install(packageEntrypoint(v2)),
    ]);

    expect(one.dir).not.toBe(two.dir);
    const load = async (modulePath: string) =>
      (await import(modulePath)) as {
        makeStep: (options: { key: string }) => {
          entrypoint: { fn: (input: { n: number }) => unknown };
        };
      };
    expect(
      (await load(one.modulePath))
        .makeStep({ key: "k" })
        .entrypoint.fn({ n: 1 }),
    ).toEqual({ version: "1.0.0", doubled: 2 });
    expect(
      (await load(two.modulePath))
        .makeStep({ key: "k" })
        .entrypoint.fn({ n: 1 }),
    ).toEqual({ version: "2.0.0", doubled: 2 });
  });

  test("concurrent installs of one version leave one complete folder", async () => {
    const tarball = await packFixturePackage("1.0.0");
    const cache = createLibraryCache({ root, fetcher: fakeFetcher([tarball]) });

    const installs = await Promise.all(
      [1, 2, 3].map(() => cache.install(packageEntrypoint(tarball))),
    );

    expect(
      new Set(installs.map((installed) => installed.modulePath)).size,
    ).toBe(1);
    expect(await readdir(root)).toEqual([
      libraryCacheDirName(FIXTURE_PACKAGE, "1.0.0"),
    ]);
  });

  for (const spec of [
    "file:../steps",
    "git+https://github.com/acme/steps.git",
    "workspace:*",
    "link:../steps",
    "https://example.com/steps.tgz",
    "^1.0.0",
    "latest",
  ]) {
    test(`refuses the spec ${spec} without fetching`, async () => {
      const tarball = await packFixturePackage("1.0.0");
      const fetcher = fakeFetcher([tarball]);
      const cache = createLibraryCache({ root, fetcher });

      await expect(
        cache.install(
          packageEntrypoint(tarball, {
            versionSpec: spec,
            resolvedVersion: spec,
          }),
        ),
      ).rejects.toBeInstanceOf(UnsupportedPackageEntrypointError);
      expect(fetcher.fetched).toEqual([]);
    });
  }
});
