import { z } from "zod";

/**
 * The format of an image runtime's `ref`: an OCI image reference,
 * `[registry[:port]/]name[:tag][@digest]`, following the grammar of
 * `distribution/reference` (what `docker pull` accepts).
 *
 * - The registry is a hostname (`ghcr.io`, `localhost`) or an IP, with an
 *   optional port.
 * - Repository path components are lowercase letters and digits, joined by
 *   `.`, `_`, `__` or runs of `-`.
 * - A tag is up to 128 word characters, `.` or `-`, not starting with `.` or `-`.
 * - A digest is `algorithm:hex` (e.g. `sha256:…`); allowed, not required.
 * - The name (registry plus repository) is at most 255 characters.
 *
 * Purely lexical: whether the image exists is the worker's concern.
 */

export const MAX_OCI_IMAGE_NAME_LENGTH = 255;

const DOMAIN_COMPONENT = String.raw`(?:[a-zA-Z0-9]|[a-zA-Z0-9][a-zA-Z0-9-]*[a-zA-Z0-9])`;
const DOMAIN_NAME = String.raw`${DOMAIN_COMPONENT}(?:\.${DOMAIN_COMPONENT})*`;
const IPV6 = String.raw`\[(?:[a-fA-F0-9:]+)\]`;
const DOMAIN = String.raw`(?:${DOMAIN_NAME}|${IPV6})(?::[0-9]+)?`;
const ALPHA_NUMERIC = String.raw`[a-z0-9]+`;
const SEPARATOR = String.raw`(?:[_.]|__|[-]+)`;
const PATH_COMPONENT = String.raw`${ALPHA_NUMERIC}(?:${SEPARATOR}${ALPHA_NUMERIC})*`;
const REMOTE_NAME = String.raw`${PATH_COMPONENT}(?:/${PATH_COMPONENT})*`;
const TAG = String.raw`[\w][\w.-]{0,127}`;
const DIGEST = String.raw`[A-Za-z][A-Za-z0-9]*(?:[-_+.][A-Za-z][A-Za-z0-9]*)*:[0-9a-fA-F]{32,}`;

const OCI_IMAGE_REF = new RegExp(
  String.raw`^(?:(${DOMAIN})/)?(${REMOTE_NAME})(?::${TAG})?(?:@${DIGEST})?$`,
);
const FIRST_PATH_COMPONENT = new RegExp(`^${PATH_COMPONENT}$`);

/**
 * Like `docker pull`, a first component is a registry only when it has a
 * `.` or `:` or is `localhost`; otherwise it is part of the repository.
 */
function isOciImageRef(ref: string): boolean {
  const match = OCI_IMAGE_REF.exec(ref);
  if (match === null) return false;
  const [, domain, remoteName = ""] = match;
  if (
    domain !== undefined &&
    domain !== "localhost" &&
    !/[.:]/.test(domain) &&
    !FIRST_PATH_COMPONENT.test(domain)
  ) {
    return false;
  }
  const nameLength =
    (domain === undefined ? 0 : domain.length + 1) + remoteName.length;
  return nameLength <= MAX_OCI_IMAGE_NAME_LENGTH;
}

export const ociImageRefSchema = z
  .string()
  .min(1, { message: "must not be empty" })
  .refine((ref) => !/\s/.test(ref), {
    message: "must not contain whitespace",
  })
  .refine(isOciImageRef, {
    message: `must be an OCI image reference, [registry/]name[:tag][@digest], with a lowercase repository name of at most ${String(MAX_OCI_IMAGE_NAME_LENGTH)} characters`,
  })
  .describe(
    "An OCI image reference, `[registry[:port]/]name[:tag][@digest]`, e.g. `ghcr.io/acme/ci:1`.",
  );

export type OciImageRef = z.output<typeof ociImageRefSchema>;
