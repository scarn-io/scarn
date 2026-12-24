/**
 * Turns Docker failures of an image runtime (`{ kind: "image", ref }`) into
 * errors that name the image and the fix. The devcontainer CLI pulls the image
 * itself and only reports `Command failed: docker pull <ref>`; the reason is in
 * the `Error response from daemon: …` lines of its output. Those lines are the
 * only ones classified: the CLI also logs "No manifest found" and "No such
 * image" for images that pull fine.
 *
 * Scarn never stores registry credentials: a private image is pulled with the
 * worker machine's own `docker login`.
 */

export type ImagePullFailureKind = "not_found" | "access_denied" | "platform";

export type ImageRuntimeFailure =
  | { kind: ImagePullFailureKind; detail: string; platform: string | null }
  | { kind: "no_shell"; detail: string };

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /(?:\x9B|\x1B\[)[0-?]*[ -/]*[@-~]/gu;

const NO_SHELL_PATTERNS = [
  /exec: "(?:\/bin\/)?sh": stat \/bin\/sh: no such file or directory/iu,
  /exec: "(?:\/bin\/)?sh": executable file not found in \$PATH/iu,
];

const PLATFORM_PATTERNS = [
  /no matching manifest for (\S+) in the manifest list/iu,
  /image's platform \(\S+\) does not match the detected host platform \((\S+)\)/iu,
];

const NOT_FOUND_PATTERNS = [
  /manifest unknown/iu,
  /manifest for \S+ not found/iu,
];

const ACCESS_DENIED_PATTERNS = [
  /pull access denied/iu,
  /repository does not exist or may require 'docker login'/iu,
  /unauthorized/iu,
  /authentication required/iu,
  /denied/iu,
  /not found/iu,
];

/**
 * Split devcontainer CLI output (newline-delimited JSON log events, or plain
 * text) into plain lines, with each JSON event's embedded text expanded.
 */
function outputLines(output: string): string[] {
  const lines: string[] = [];
  for (const rawLine of output.split("\n")) {
    const trimmed = rawLine.trim();
    let text = trimmed;
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        const value = parsed["text"] ?? parsed["message"];
        text = typeof value === "string" ? value : "";
      } catch {
        text = trimmed;
      }
    }
    for (const line of text.replace(ANSI_ESCAPE, "").split(/\r?\n/u)) {
      if (line.trim().length > 0) lines.push(line.trim());
    }
  }
  return lines;
}

function firstMatch(
  lines: readonly string[],
  patterns: readonly RegExp[],
): { line: string; match: RegExpMatchArray } | null {
  for (const line of lines) {
    for (const pattern of patterns) {
      const match = line.match(pattern);
      if (match) return { line, match };
    }
  }
  return null;
}

/**
 * Classify the Docker failure in devcontainer CLI output, or in a `docker exec`
 * error message. Returns null when the output shows no image failure.
 */
export function classifyImageRuntimeFailure(
  output: string,
): ImageRuntimeFailure | null {
  const lines = outputLines(output);
  const noShell = firstMatch(lines, NO_SHELL_PATTERNS);
  if (noShell) return { kind: "no_shell", detail: noShell.line };

  const daemonLines = lines.filter((line) =>
    /error response from daemon/iu.test(line),
  );
  const platform = firstMatch(daemonLines, PLATFORM_PATTERNS);
  if (platform) {
    return {
      kind: "platform",
      detail: platform.line,
      platform: platform.match[1] ?? null,
    };
  }
  const notFound = firstMatch(daemonLines, NOT_FOUND_PATTERNS);
  if (notFound) {
    return { kind: "not_found", detail: notFound.line, platform: null };
  }
  const denied = firstMatch(
    daemonLines.filter((line) => !/no such image/iu.test(line)),
    ACCESS_DENIED_PATTERNS,
  );
  if (denied) {
    return { kind: "access_denied", detail: denied.line, platform: null };
  }
  return null;
}

/** The registry host of an image ref, or null for Docker Hub. */
export function imageRegistryHost(ref: string): string | null {
  const [first, ...rest] = ref.split("/");
  if (rest.length === 0 || first === undefined) return null;
  return first.includes(".") || first.includes(":") || first === "localhost"
    ? first
    : null;
}

function dockerLoginCommand(ref: string): string {
  const host = imageRegistryHost(ref);
  return host ? `docker login ${host}` : "docker login";
}

function pullFailureMessage(
  ref: string,
  failure: { kind: ImagePullFailureKind; platform: string | null },
): string {
  switch (failure.kind) {
    case "not_found":
      return `Image ${ref} was not found in its registry. Check the image name and tag.`;
    case "access_denied":
      return (
        `Could not pull image ${ref}: the registry denied access. The image ` +
        `may not exist, or it is private: run \`${dockerLoginCommand(ref)}\` ` +
        `on the worker machine. Scarn pulls with the worker's Docker ` +
        `credentials and does not store registry credentials.`
      );
    case "platform":
      return (
        `Image ${ref} has no build for the worker's platform` +
        `${failure.platform ? ` (${failure.platform})` : ""}. Publish the ` +
        `image for that platform, or run the step on a worker whose ` +
        `platform the image supports.`
      );
  }
}

export class ImageRuntimePullError extends Error {
  readonly ref: string;
  readonly reason: ImagePullFailureKind;

  constructor(
    ref: string,
    failure: {
      kind: ImagePullFailureKind;
      detail: string;
      platform: string | null;
    },
    options?: { cause?: unknown },
  ) {
    super(`${pullFailureMessage(ref, failure)} (${failure.detail})`, options);
    this.name = "ImageRuntimePullError";
    this.ref = ref;
    this.reason = failure.kind;
  }
}

export class ImageRuntimeShellMissingError extends Error {
  readonly ref: string;

  constructor(ref: string, options?: { cause?: unknown }) {
    super(
      `Image ${ref} has no POSIX sh; Scarn needs /bin/sh in the image to start the agent.`,
      options,
    );
    this.name = "ImageRuntimeShellMissingError";
    this.ref = ref;
  }
}

/** Everything an error carries that may hold Docker's output. */
// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    parts.push(current.message);
    for (const key of ["rawOutput", "stderr"] as const) {
      const value = (current as Error & Record<string, unknown>)[key];
      if (typeof value === "string") parts.push(value);
    }
    current = current.cause;
  }
  if (parts.length === 0) parts.push(String(error));
  return parts.join("\n");
}

/**
 * Rethrow-ready form of a launch failure of image runtime `ref`: an
 * {@link ImageRuntimePullError} or {@link ImageRuntimeShellMissingError} when
 * Docker's output shows why, else the error unchanged.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
export function toImageRuntimeError(error: unknown, ref: string): unknown {
  if (
    error instanceof ImageRuntimePullError ||
    error instanceof ImageRuntimeShellMissingError
  ) {
    return error;
  }
  const failure = classifyImageRuntimeFailure(errorText(error));
  if (!failure) return error;
  if (failure.kind === "no_shell") {
    return new ImageRuntimeShellMissingError(ref, { cause: error });
  }
  return new ImageRuntimePullError(ref, failure, { cause: error });
}
