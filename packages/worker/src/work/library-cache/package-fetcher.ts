/**
 * Where the library cache gets a package's tarball. The npm registry
 * implementation reads `NPM_CONFIG_REGISTRY` (or `npm_config_registry`) and
 * falls back to the public registry; `.npmrc` files are not read. The caller
 * checks the bytes against the entrypoint's integrity, so the registry's own
 * `dist.integrity` is not trusted.
 */
export type PackageFetcher = {
  fetchTarball(input: {
    packageName: string;
    version: string;
  }): Promise<Uint8Array>;
};

const DEFAULT_REGISTRY = "https://registry.npmjs.org";

export function npmRegistryUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const configured =
    env["NPM_CONFIG_REGISTRY"]?.trim() || env["npm_config_registry"]?.trim();
  return (configured || DEFAULT_REGISTRY).replace(/\/+$/u, "");
}

/** A scoped name's slash is escaped in registry document URLs. */
const registryPackagePath = (packageName: string): string =>
  packageName.replace("/", "%2f");

export function createNpmRegistryFetcher(
  options: {
    registry?: string;
    fetch?: typeof fetch;
  } = {},
): PackageFetcher {
  const registry = options.registry ?? npmRegistryUrl();
  const doFetch = options.fetch ?? fetch;
  return {
    async fetchTarball({ packageName, version }) {
      const manifestUrl = `${registry}/${registryPackagePath(packageName)}/${encodeURIComponent(version)}`;
      const manifestResponse = await doFetch(manifestUrl, {
        headers: { accept: "application/json" },
      });
      if (!manifestResponse.ok) {
        throw new Error(
          `Could not find ${packageName}@${version} in the registry (${manifestUrl}: HTTP ${String(manifestResponse.status)})`,
        );
      }
      const manifest = (await manifestResponse.json()) as {
        dist?: { tarball?: unknown };
      };
      const tarballUrl = manifest.dist?.tarball;
      if (typeof tarballUrl !== "string" || tarballUrl === "") {
        throw new Error(
          `The registry has no tarball for ${packageName}@${version}`,
        );
      }
      const tarballResponse = await doFetch(tarballUrl);
      if (!tarballResponse.ok) {
        throw new Error(
          `Could not download ${packageName}@${version} (${tarballUrl}: HTTP ${String(tarballResponse.status)})`,
        );
      }
      return new Uint8Array(await tarballResponse.arrayBuffer());
    },
  };
}
