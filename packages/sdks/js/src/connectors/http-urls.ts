/**
 * URL checks for HTTP connections (ADR 0040): a connection's `baseUrl` must
 * be public `https` with no query, fragment or credentials, and an
 * operation's path must stay under it.
 */

const PATH_PATTERN =
  /^\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@/{}]|%[0-9A-Fa-f]{2})*$/u;
const PATH_TEMPLATE_PATTERN = /\{([^{}]*)\}/gu;
const ENCODED_SEPARATOR_PATTERN = /%(?:2f|5c|2e)/iu;
const MAX_PATH_LENGTH = 2048;

/** A path, query or header parameter name an operation may declare. */
export const HTTP_PARAM_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/u;

/** The `{name}` placeholders in an operation's path, in order. */
export function httpPathParamNames(path: string): string[] {
  return [...path.matchAll(PATH_TEMPLATE_PATTERN)].map(
    (match) => match[1] ?? "",
  );
}

/**
 * Problems with an operation's path: it must start with `/`, stay relative
 * to `baseUrl`, and hold no `..`, `//`, encoded slashes or unmatched braces.
 */
export function httpOperationPathProblems(path: string): string[] {
  if (path.length > MAX_PATH_LENGTH) {
    return [`path must be at most ${String(MAX_PATH_LENGTH)} characters`];
  }
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("://")) {
    return [`path "${path}" must start with "/" and be relative to baseUrl`];
  }
  if (!PATH_PATTERN.test(path)) {
    return [
      `path "${path}" may only use URL path characters (no query string, fragment, spaces or "\\")`,
    ];
  }
  const problems: string[] = [];
  if (path.includes("//")) {
    problems.push(`path "${path}" must not contain "//"`);
  }
  if (ENCODED_SEPARATOR_PATTERN.test(path)) {
    problems.push(
      `path "${path}" must not contain encoded slashes or dots (%2F, %5C, %2E)`,
    );
  }
  const segments = path.split("/");
  if (segments.some((segment) => segment === ".." || segment === ".")) {
    problems.push(`path "${path}" must not contain "." or ".." segments`);
  }
  const withoutTemplates = path.replace(PATH_TEMPLATE_PATTERN, "");
  if (withoutTemplates.includes("{") || withoutTemplates.includes("}")) {
    problems.push(`path "${path}" has an unmatched "{" or "}"`);
  }
  for (const name of httpPathParamNames(path)) {
    if (!HTTP_PARAM_NAME_PATTERN.test(name)) {
      problems.push(`path: {${name}} is not a valid parameter name`);
    }
  }
  return problems;
}

/** Problems matching a path's `{param}`s with the declared path parameters, both ways. */
export function httpPathTemplateProblems(
  path: string,
  declared: readonly string[],
): string[] {
  const problems: string[] = [];
  const declaredNames = new Set(declared);
  const seen = new Set<string>();
  for (const name of httpPathParamNames(path)) {
    if (seen.has(name)) {
      problems.push(`path: {${name}} appears more than once`);
    }
    seen.add(name);
    if (!declaredNames.has(name)) {
      problems.push(`path: {${name}} is not declared in params.path`);
    }
  }
  for (const name of declared) {
    if (!seen.has(name)) {
      problems.push(`params.path.${name}: the path has no {${name}}`);
    }
  }
  return problems;
}

/**
 * `url` with its host lowercased, a default port dropped and a trailing
 * slash removed. Null unless it is an absolute `https` URL on a public host
 * name with no query string, fragment or credentials.
 */
export function normalizeHttpBaseUrl(url: string): string | null {
  if (url.includes("?") || url.includes("#")) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  if (!isPublicHostName(parsed.hostname)) return null;
  if (ENCODED_SEPARATOR_PATTERN.test(parsed.pathname)) return null;
  if (parsed.pathname.includes("//")) return null;
  const pathname = parsed.pathname.replace(/\/+$/u, "");
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

/** Problems with a connection's `baseUrl`; empty when it is valid. */
export function httpBaseUrlProblems(url: string): string[] {
  return normalizeHttpBaseUrl(url) === null
    ? [
        `baseUrl "${url}" must be a public https URL with no query string, fragment or credentials`,
      ]
    : [];
}

function isPublicHostName(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/u, "");
  if (host.startsWith("[")) return false;
  if (!host.includes(".")) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return false;
  }
  const octets = host.split(".");
  if (octets.length === 4 && octets.every((part) => /^\d{1,3}$/u.test(part))) {
    return isPublicIpv4(octets.map(Number));
  }
  return true;
}

function isPublicIpv4([a = 0, b = 0]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  return true;
}
