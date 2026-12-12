import { version } from "../../../../../sdks/js/package.json";
import type { LibraryPackageInfo } from "../application/library-package-info";

/**
 * The bundled `@scarn/sdk`'s version from its `package.json`, and its
 * tarball's integrity from `SCARN_SDK_INTEGRITY` (set when the published
 * version is deployed; unset, code-step entries can't be installed).
 */
export const bundledLibraryPackageInfo = (
  env: Readonly<Record<string, string | undefined>>,
): LibraryPackageInfo => ({
  version,
  integrity: env["SCARN_SDK_INTEGRITY"]?.trim() || null,
});
