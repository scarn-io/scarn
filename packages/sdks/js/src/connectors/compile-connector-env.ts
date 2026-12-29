/**
 * Turns a backend's inline `Env.*` values back into today's wire shape (plan
 * decision 11): each value becomes an `{env:NAME}` (or `{basic:U:P}`)
 * placeholder and a server `vars` entry, so a connector compiles to the
 * same wire output the removed `defineMcp` servers did.
 *
 * - In `environment`, the variable is named by its key.
 * - In a header, an `Env.secret` is named by its secret and an `Env.inherit`
 *   by its `from`. A literal or `Env.value` reads nothing, so it is named
 *   after the header (`Notion-Version` → `NOTION_VERSION`); a literal is
 *   still a placeholder because stored headers may hold nothing else.
 * - In an `Env.template`, `Env.value` parts join the text around them. A
 *   leading auth scheme (`Bearer `) stays literal; any other text becomes a
 *   value variable named `<HEADER>_TEXT_<n>`.
 * - `Env.basic(user, pass)` becomes `Basic {basic:USER:PASS}`; a value part
 *   is named `<HEADER>_USER` or `<HEADER>_PASS`.
 *
 * The same value used twice is one entry; two different values compiling to
 * the same name throw, naming both places.
 */
import {
  Env,
  type EnvEntry,
  type EnvPart,
  type EnvRecord,
  type EnvTemplate,
} from "../steps/env";
import type { BackendEnvironmentValue, BackendHeaderValue } from "./backend";
import { AuthoringError } from "../pipelines/errors";

const AUTH_SCHEME_TEXT = /^(?:bearer|basic|token)\s+$/iu;

type Origin = { readonly at: string; readonly identity: string };

/** Collects `vars` entries by name, merging equal ones and refusing clashes. */
class VarCollector {
  readonly vars: EnvRecord = {};
  private readonly origins = new Map<string, Origin>();

  constructor(private readonly label: string) {}

  add(name: string, entry: EnvEntry, at: string): string {
    const identity = JSON.stringify(identityOf(name, entry));
    const seen = this.origins.get(name);
    if (seen === undefined) {
      this.origins.set(name, { at, identity });
      this.vars[name] = entry;
    } else if (seen.identity !== identity) {
      throw new AuthoringError(
        "CONNECTOR_VAR_CONFLICT",
        `${this.label}: ${seen.at} and ${at} both compile to the variable ${name} with different values; read different names or the same value`,
      );
    }
    return name;
  }
}

function identityOf(name: string, entry: EnvEntry): Record<string, unknown> {
  if (typeof entry === "string") return { kind: "value", value: entry };
  switch (entry.kind) {
    case "value":
      return { kind: "value", value: entry.value, secret: entry.secret };
    case "secret":
      return { kind: "secret", secretName: entry.secretName };
    case "inherit":
      return {
        kind: "inherit",
        from: entry.from ?? name,
        secret: entry.secret,
        optional: entry.optional,
        default: entry.default,
      };
  }
}

/** A literal the backend checks already allowed, as a value variable. */
function literal(value: string, secret = false): EnvEntry {
  return Env.value({ value, secret, unsafeAllowStatic: true });
}

function asVar(part: EnvPart): EnvEntry {
  return part.kind === "value" ? literal(part.value, part.secret) : part;
}

/** `X-Api-Key` → `X_API_KEY`. */
export function headerVariableName(header: string): string {
  const name = header.toUpperCase().replace(/[^A-Z0-9_]/gu, "_");
  return /^[0-9]/u.test(name) ? `_${name}` : name;
}

function readName(part: EnvPart, fallback: string): string {
  if (part.kind === "secret") return part.secretName;
  if (part.kind === "inherit") return part.from ?? fallback;
  return fallback;
}

/** `environment` values as `{env:KEY}` placeholders, adding their `vars`. */
export function compileEnvironment(
  environment: Readonly<Record<string, BackendEnvironmentValue>>,
  collector: VarCollector,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).map(([key, value]) => {
      const entry = typeof value === "string" ? literal(value) : asVar(value);
      collector.add(key, entry, `backend.environment.${key}`);
      return [key, `{env:${key}}`];
    }),
  );
}

type TemplatePiece = { text: string } | { part: EnvPart };

function templatePieces(template: EnvTemplate): TemplatePiece[] {
  const pieces: TemplatePiece[] = [];
  const pushText = (text: string): void => {
    const last = pieces.at(-1);
    if (last !== undefined && "text" in last) last.text += text;
    else if (text !== "") pieces.push({ text });
  };
  template.strings.forEach((text, index) => {
    pushText(text);
    const part = template.values[index];
    if (part === undefined) return;
    if (part.kind === "value") pushText(part.value);
    else pieces.push({ part });
  });
  return pieces;
}

function compileTemplate(
  header: string,
  template: EnvTemplate,
  collector: VarCollector,
): string {
  const at = `backend.headers.${header}`;
  const base = headerVariableName(header);
  const pieces = templatePieces(template);
  const first = pieces[0];
  if (pieces.length === 1 && first !== undefined && "text" in first) {
    return `{env:${collector.add(base, literal(first.text), at)}}`;
  }
  let textCount = 0;
  return pieces
    .map((piece, index) => {
      if ("part" in piece) {
        const name = readName(piece.part, base);
        return `{env:${collector.add(name, asVar(piece.part), at)}}`;
      }
      if (index === 0 && AUTH_SCHEME_TEXT.test(piece.text)) return piece.text;
      textCount += 1;
      const name = `${base}_TEXT_${String(textCount)}`;
      return `{env:${collector.add(name, literal(piece.text), at)}}`;
    })
    .join("");
}

function compileHeader(
  header: string,
  value: BackendHeaderValue,
  collector: VarCollector,
): string {
  const at = `backend.headers.${header}`;
  const base = headerVariableName(header);
  if (typeof value === "string") {
    return `{env:${collector.add(base, literal(value), at)}}`;
  }
  switch (value.kind) {
    case "template":
      return compileTemplate(header, value, collector);
    case "basic": {
      const user = collector.add(
        readName(value.user, `${base}_USER`),
        asVar(value.user),
        at,
      );
      const pass = collector.add(
        readName(value.pass, `${base}_PASS`),
        asVar(value.pass),
        at,
      );
      return `Basic {basic:${user}:${pass}}`;
    }
    default:
      return `{env:${collector.add(readName(value, base), asVar(value), at)}}`;
  }
}

/** `headers` values as placeholders, adding their `vars`. */
export function compileHeaders(
  headers: Readonly<Record<string, BackendHeaderValue>>,
  collector: VarCollector,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([header, value]) => [
      header,
      compileHeader(header, value, collector),
    ]),
  );
}

/** A fresh collector whose errors start with `label`. */
export function varCollector(label: string): VarCollector {
  return new VarCollector(label);
}

export type { VarCollector };
