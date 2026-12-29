/**
 * A code step's package entrypoint: a factory function in an npm package that
 * returns the step. The server stores it on the step definition and the
 * worker installs `package@resolvedVersion` into its own cache, checks the
 * tarball against `integrity`, imports `module` from the package, calls
 * `factory(options)` and runs the returned step's `fn`.
 *
 * Only exact registry versions are allowed: `git:`, `file:`, `workspace:`,
 * `link:`, URL specs, ranges and tags can't be resolved from the server or
 * checked by integrity. `versionSpec` is the version the user asked for and
 * `resolvedVersion` the one the server built with; both are exact for now.
 *
 * `options.key` is the step's key: the worker checks the step the factory
 * returns has the step definition's key.
 */
import { z } from "zod";

/** npm package names: optional `@scope/`, lowercase URL-safe characters. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u;

/** An exact semver version: `1.2.3`, `1.2.3-beta.1`, `1.2.3+build.5`. */
const EXACT_VERSION =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

/** A Subresource Integrity string for the package tarball. */
const SHA512_INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/u;

const MODULE_SEGMENT = /^[A-Za-z0-9._@-]+$/u;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

const UNSUPPORTED_SPEC_PREFIXES = [
  "git:",
  "git+",
  "github:",
  "gitlab:",
  "bitbucket:",
  "file:",
  "workspace:",
  "link:",
  "npm:",
  "http:",
  "https:",
] as const;

/**
 * Why `spec` is not an exact registry version, or `null` when it is. Names
 * the kind of spec so the error says what isn't supported.
 */
export function unsupportedVersionSpecReason(spec: string): string | null {
  const lower = spec.trim().toLowerCase();
  const prefix = UNSUPPORTED_SPEC_PREFIXES.find((candidate) =>
    lower.startsWith(candidate),
  );
  if (prefix) {
    return `"${spec}" is a ${prefix.replace(/[:+]$/u, "")} spec; only exact registry versions are supported`;
  }
  if (lower.includes("/") || lower.includes(":")) {
    return `"${spec}" is not a registry version; only exact registry versions are supported`;
  }
  if (!EXACT_VERSION.test(spec)) {
    return `"${spec}" is not an exact version (ranges and tags are not supported yet)`;
  }
  return null;
}

const versionSchema = z.string().superRefine((value, context) => {
  const reason = unsupportedVersionSpecReason(value);
  if (reason) context.addIssue({ code: "custom", message: reason });
});

/** Why `modulePath` is not a safe subpath of a package, or `null`. */
function unsafeModulePathReason(modulePath: string): string | null {
  if (modulePath.startsWith("/") || modulePath.startsWith("\\")) {
    return "module must be relative to the package";
  }
  const segments = modulePath.split("/");
  if (
    segments.some(
      (segment) =>
        segment === "" ||
        segment === "." ||
        segment === ".." ||
        !MODULE_SEGMENT.test(segment),
    )
  ) {
    return `module "${modulePath}" must be a plain subpath of the package (no "..", "." or empty segments)`;
  }
  return null;
}

const jsonObjectSchema = z.record(z.string(), z.json());

/** The write rules for a package entrypoint. */
export const packageEntrypointSchema = z.strictObject({
  kind: z.literal("package"),
  package: z
    .string()
    .max(214)
    .regex(PACKAGE_NAME, "package must be a valid npm package name"),
  versionSpec: versionSchema,
  resolvedVersion: versionSchema,
  integrity: z
    .string()
    .regex(SHA512_INTEGRITY, "integrity must be a sha512 integrity string"),
  module: z.string().superRefine((value, context) => {
    const reason = unsafeModulePathReason(value);
    if (reason) context.addIssue({ code: "custom", message: reason });
  }),
  factory: z
    .string()
    .regex(IDENTIFIER, "factory must be a JavaScript identifier"),
  options: jsonObjectSchema.refine(
    (options) =>
      typeof options["key"] === "string" && options["key"].trim() !== "",
    { message: "options.key must name the step" },
  ),
});

export type PackageEntrypoint = z.infer<typeof packageEntrypointSchema>;

/** The bare specifier that imports `module` from the entrypoint's package. */
export function packageEntrypointSpecifier(
  entrypoint: Pick<PackageEntrypoint, "package" | "module">,
): string {
  return `${entrypoint.package}/${entrypoint.module}`;
}
