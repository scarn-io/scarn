import {
  containsInputToken,
  type EnvVarApplies,
  type EnvVarSpecInput,
  type EnvVarsInput,
} from "../env-vars";
import {
  createPromptInputProxy,
  type PromptInputProxy,
} from "./prompt-template";
import { AuthoringError } from "../pipelines/errors";

/**
 * Authoring helpers for a step's `environment.vars` option, and the definition-time
 * normalization that turns the authored record into the `envJson` wire shape
 * (`../../env-vars.ts`).
 */

const SECRET_LOOKING_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE/i;

/**
 * True for names that look like they hold a credential. A static (input-free)
 * literal on such a name is rejected at definition time unless the author opts
 * in with `unsafeAllowStatic`.
 */
export function isSecretLookingEnvName(name: string): boolean {
  return SECRET_LOOKING_NAME.test(name);
}

/**
 * Which process a variable reaches. `agent` (the default) is the agent or code
 * step process. `setup` is only the `devcontainer up` process, where
 * `initializeCommand` runs; it overrides the worker's own variable of the same
 * name and is not added to the container, so forward it with
 * `${localEnv:NAME:default}` in `devcontainer.json` if the container needs it.
 * `both` is both. `setup` and `both` are rejected on `Runtime.host()`, which
 * has no container to set up.
 */
export type EnvAppliesOpt = {
  readonly applies?: EnvVarApplies;
};

export type ValueOpts = EnvAppliesOpt & {
  readonly value: string;
  readonly secret?: boolean;
  /**
   * Allows a static (input-free) value on a secret-looking name such as
   * `API_TOKEN`. Never serialized. A static value is still stored in
   * plaintext, so only use this for values that are not actually secret.
   */
  readonly unsafeAllowStatic?: boolean;
};

/**
 * `secret: true` and `default` are mutually exclusive: a default is stored in
 * the definition in plaintext.
 */
export type InheritOpts = EnvAppliesOpt &
  (
    | {
        readonly from?: string;
        readonly secret: true;
        readonly optional?: boolean;
        readonly default?: never;
      }
    | {
        readonly from?: string;
        readonly secret?: false;
        readonly optional?: boolean;
        readonly default?: string;
      }
  );

export type EnvValue<TSecret extends boolean = boolean> = {
  readonly kind: "value";
  readonly value: string;
  readonly secret: TSecret;
  readonly unsafeAllowStatic: boolean;
  readonly applies: EnvVarApplies;
};

export type EnvInherit<
  TSecret extends boolean = boolean,
  TOptional extends boolean = boolean,
  TDefault extends string | undefined = string | undefined,
> = {
  readonly kind: "inherit";
  readonly from: string | undefined;
  readonly secret: TSecret;
  readonly optional: TOptional;
  readonly default: TDefault;
  readonly applies: EnvVarApplies;
};

/** A project secret saved in Scarn, referenced by name. Always masked. */
export type EnvSecret = {
  readonly kind: "secret";
  readonly secretName: string;
  readonly applies: EnvVarApplies;
};

/**
 * A header value built from `Env.*` values: the literal text between them is
 * kept, and each `${}` is read on the worker. Written with `Env.template`.
 */
export type EnvTemplate = {
  readonly kind: "template";
  readonly strings: readonly string[];
  readonly values: readonly EnvPart[];
};

/** `Basic base64(user + ":" + pass)`, both read on the worker. Written with `Env.basic`. */
export type EnvBasic = {
  readonly kind: "basic";
  readonly user: EnvPart;
  readonly pass: EnvPart;
};

/** The values `Env.template` and `Env.basic` are built from. */
export type EnvPart = EnvValue | EnvInherit | EnvSecret;

/** Any value an `Env.*` helper returns. */
export type EnvRef = EnvPart | EnvTemplate | EnvBasic;

export type EnvEntry = string | EnvValue | EnvInherit | EnvSecret;
export type EnvRecord = Record<string, EnvEntry>;

/** Runs once at definition time, against the same input proxy `agentPrompt` uses. */
export type EnvFn<TInput, TEnv extends EnvRecord = EnvRecord> = (context: {
  input: PromptInputProxy<TInput>;
}) => TEnv;

type SecretOf<O> = O extends { secret: infer S }
  ? S extends false
    ? false
    : true
  : false;

type OptionalOf<O> = O extends { optional: infer P }
  ? P extends false
    ? false
    : true
  : false;

type DefaultOf<O> = O extends { default: infer D extends string }
  ? D
  : undefined;

type PromptEntryValue<E> = E extends { kind: "inherit" }
  ? E extends { default: string }
    ? string
    : E extends { optional: false }
      ? string
      : string | undefined
  : string;

/**
 * The `env` object an `agentPrompt` callback receives when the step declares
 * `environment.vars`: only declared, non-secret keys. An entry whose secrecy is
 * not provably `false` is dropped.
 */
export type PromptEnv<TEnv extends EnvRecord> = {
  [
    K in keyof TEnv as TEnv[K] extends string
      ? K
      : TEnv[K] extends { secret: false }
        ? K
        : never
  ]: PromptEntryValue<TEnv[K]>;
};

/**
 * The prompt `env` type for a step: a string record for an environment given
 * by name, strict (`PromptEnv`) for an environment handle or once inline
 * `environment.vars` is declared, and an optional string record otherwise.
 * Undeclared `vars` leaves `TEnv` at its `EnvRecord` default, whose index
 * signature is the marker; a handle typed as plain `EnvironmentHandle` (vars
 * unknown) gets the string record. `TNamed` is the step's named environment,
 * if any.
 */
export type PromptEnvContext<
  TEnv extends EnvRecord,
  TNamed extends string | { readonly __env: EnvRecord } | undefined = undefined,
> = [TNamed] extends [string]
  ? Record<string, string>
  : [TNamed] extends [{ readonly __env: infer THandleEnv extends EnvRecord }]
    ? string extends keyof THandleEnv
      ? Record<string, string>
      : PromptEnv<THandleEnv>
    : string extends keyof TEnv
      ? PromptInputProxy<Record<string, string | undefined>>
      : PromptEnv<TEnv>;

/**
 * Entries produced by `Env.value`/`Env.inherit`/`Env.secret`. Anything else in the record
 * is a bare value, which is usually an input-proxy object rather than a
 * primitive string, so it cannot be told apart by `typeof` or by shape (the
 * proxy answers every property read).
 */
const helperEntries = new WeakSet();

function brand<T extends EnvRef>(entry: T): T {
  helperEntries.add(entry);
  return entry;
}

export const Env = {
  /**
   * A literal or `{{input.…}}` template value. Same as writing a bare string,
   * with an explicit `secret` flag.
   *
   * - Source: the step definition itself, rendered against the run's input.
   * - Stored: yes, as the template, in plaintext. Visible in the API and UI.
   * - Masked: in logs, when `secret` is true. A secret must contain an
   *   `{{input.…}}` token, because a static secret would be stored in
   *   plaintext.
   */
  value<const O extends ValueOpts>(opts: O): EnvValue<SecretOf<O>> {
    return brand({
      kind: "value",
      value: opts.value,
      secret: (opts.secret ?? false) as SecretOf<O>,
      unsafeAllowStatic: opts.unsafeAllowStatic ?? false,
      applies: opts.applies ?? "agent",
    });
  },

  /**
   * Reads the variable from the **worker** host (`.scarn/.env`, then
   * `process.env`), not from the devcontainer's `containerEnv`. The name
   * defaults to the key; `from` renames it.
   *
   * - Source: the worker environment at run time.
   * - Stored: only the variable name (plus `default`, which is plaintext).
   * - Masked: in logs, when `secret` is true. A secret cannot carry a
   *   `default`.
   *
   * A required variable that is missing from the worker fails the step before
   * it starts; `optional` omits it, and `default` fills it.
   *
   * `applies: "setup"` hands it to `devcontainer up` instead of the agent, for
   * example to steer the repo's `initializeCommand`.
   */
  inherit<const O extends InheritOpts = Record<never, never>>(
    opts?: O,
  ): EnvInherit<SecretOf<O>, OptionalOf<O>, DefaultOf<O>> {
    return brand({
      kind: "inherit",
      from: opts?.from,
      secret: (opts?.secret ?? false) as SecretOf<O>,
      optional: (opts?.optional ?? false) as OptionalOf<O>,
      default: opts?.default as DefaultOf<O>,
      applies: opts?.applies ?? "agent",
    });
  },

  /**
   * Reads a project secret saved in Scarn, looked up by `secretName` at run
   * time (the worker's `.scarn/.env` first, then Scarn; never `process.env`).
   * The variable name comes from the key and may differ from the secret name.
   *
   * - Stored: only the secret's name.
   * - Masked: always. A secret variable has no default.
   */
  secret(secretName: string, opts?: EnvAppliesOpt): EnvSecret {
    return brand({
      kind: "secret",
      secretName,
      applies: opts?.applies ?? "agent",
    });
  },

  /**
   * A connector header built from text and `Env.*` values, as a tagged
   * template: ``Env.template`Bearer ${Env.secret("VENDOR_TOKEN")}` ``. Every
   * `${}` must be an `Env.value`, `Env.inherit` or `Env.secret`.
   */
  template(
    strings: TemplateStringsArray | readonly string[],
    ...values: readonly EnvPart[]
  ): EnvTemplate {
    if (strings.length !== values.length + 1) {
      throw new AuthoringError(
        "ENV_TEMPLATE_INVALID",
        "Env.template: expected one more string than values; call it as a tagged template.",
      );
    }
    values.forEach((value, index) => {
      assertEnvPart(`Env.template: \${} #${String(index + 1)}`, value);
    });
    return brand({
      kind: "template",
      strings: Object.freeze([...strings]),
      values: Object.freeze([...values]),
    });
  },

  /**
   * A connector header's HTTP Basic credentials: the whole value
   * `Basic base64(user + ":" + pass)`, replacing `Basic {basic:USER:PASS}`.
   * `user` and `pass` are each an `Env.value`, `Env.inherit` or `Env.secret`.
   */
  basic(user: EnvPart, pass: EnvPart): EnvBasic {
    assertEnvPart("Env.basic: user", user);
    assertEnvPart("Env.basic: pass", pass);
    return brand({ kind: "basic", user, pass });
  },
} as const;

/** True for a value an `Env.*` helper returned (or `reviveEnvRef` rebuilt). */
// eslint-disable-next-line local/no-unknown-parameter-type -- runtime guard over author-supplied values
export function isEnvRef(value: unknown): value is EnvRef {
  return (
    typeof value === "object" && value !== null && helperEntries.has(value)
  );
}

/** True for an `Env.value`, `Env.inherit` or `Env.secret`. */
// eslint-disable-next-line local/no-unknown-parameter-type -- runtime guard over author-supplied values
export function isEnvPart(value: unknown): value is EnvPart {
  return (
    isEnvRef(value) &&
    (value.kind === "value" ||
      value.kind === "inherit" ||
      value.kind === "secret")
  );
}

// eslint-disable-next-line local/no-unknown-parameter-type -- runtime guard over author-supplied values
function assertEnvPart(at: string, value: unknown): void {
  if (isEnvPart(value)) return;
  throw new AuthoringError(
    "ENV_PART_INVALID",
    `${at} must be an Env.value, Env.inherit or Env.secret, not ${describeValue(value)}.`,
  );
}

// eslint-disable-next-line local/no-unknown-parameter-type -- describes author-supplied values in errors
function describeValue(value: unknown): string {
  if (isEnvRef(value)) return `an Env.${value.kind}`;
  if (typeof value === "string") return `the string ${JSON.stringify(value)}`;
  return value === null ? "null" : typeof value;
}

function isHelperEntry(entry: EnvEntry): entry is EnvPart {
  return isEnvPart(entry);
}

/**
 * An `Env.*` value that went through JSON (stored factory options lose the
 * helper branding) rebuilt by calling the same `Env.*` helper, so it is
 * indistinguishable from the original. Strings, already-branded values and
 * anything that isn't an `Env` shape are returned unchanged.
 */
export function reviveEnvRef<T>(value: T): T {
  if (typeof value !== "object" || value === null || helperEntries.has(value)) {
    return value;
  }
  const record = value as Partial<Record<string, unknown>>;
  if (
    record["kind"] === "template" &&
    Array.isArray(record["strings"]) &&
    Array.isArray(record["values"])
  ) {
    return Env.template(
      record["strings"] as string[],
      ...(record["values"] as EnvPart[]).map((part) => reviveEnvRef(part)),
    ) as T;
  }
  if (record["kind"] === "basic") {
    return Env.basic(
      reviveEnvRef(record["user"] as EnvPart),
      reviveEnvRef(record["pass"] as EnvPart),
    ) as T;
  }
  const applies = record["applies"] as EnvVarApplies | undefined;
  if (record["kind"] === "secret" && typeof record["secretName"] === "string") {
    return Env.secret(record["secretName"], { applies }) as T;
  }
  if (record["kind"] === "inherit") {
    return Env.inherit({
      from: record["from"] as string | undefined,
      secret: record["secret"] === true,
      optional: record["optional"] === true,
      default: record["default"] as string | undefined,
      applies,
    } as InheritOpts) as T;
  }
  if (record["kind"] === "value" && typeof record["value"] === "string") {
    return Env.value({
      value: record["value"],
      secret: record["secret"] === true,
      unsafeAllowStatic: record["unsafeAllowStatic"] === true,
      applies,
    }) as T;
  }
  return value;
}

function assertNotStaticSecret(
  name: string,
  value: string,
  flags: Pick<EnvValue, "secret" | "unsafeAllowStatic">,
): void {
  if (containsInputToken(value)) return;

  if (flags.secret) {
    throw new AuthoringError(
      "ENV_SECRET_STATIC",
      `Env "${name}": a secret must interpolate an input token; a static secret would be stored in plaintext. Use Env.inherit({ secret: true }) to read it from the worker.`,
    );
  }
  if (isSecretLookingEnvName(name) && !flags.unsafeAllowStatic) {
    throw new AuthoringError(
      "ENV_SECRET_STATIC",
      `Env "${name}": a static value on a secret-looking name would be stored in plaintext. Use Env.inherit({ secret: true }) to read it from the worker, or Env.value({ value, unsafeAllowStatic: true }) if it is not actually secret.`,
    );
  }
}

/** `agent` is the wire default, so it is left out. */
function appliesField(applies: EnvVarApplies): { applies?: EnvVarApplies } {
  return applies === "agent" ? {} : { applies };
}

function toEnvVarSpec(name: string, entry: EnvEntry): EnvVarSpecInput {
  const authored = entry as EnvEntry | EnvRef;
  if (isEnvRef(authored) && !isEnvPart(authored)) {
    throw new AuthoringError(
      "ENV_HEADER_ONLY",
      `Env "${name}": Env.${authored.kind} is only for a connector's headers.`,
    );
  }
  if (!isHelperEntry(entry)) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-template-expression -- a bare input reference is an input-proxy object typed as string; the template coerces it to its {{input.…}} token
    const value = `${entry}`;
    assertNotStaticSecret(name, value, {
      secret: false,
      unsafeAllowStatic: false,
    });
    return { name, source: "value", value, secret: false };
  }
  if (entry.kind === "value") {
    assertNotStaticSecret(name, entry.value, entry);
    return {
      name,
      source: "value",
      value: entry.value,
      secret: entry.secret,
      ...appliesField(entry.applies),
    };
  }
  if (entry.kind === "secret") {
    return {
      name,
      source: "secret",
      secretName: entry.secretName,
      ...appliesField(entry.applies),
    };
  }
  return {
    name,
    source: "inherit",
    from: entry.from ?? name,
    secret: entry.secret,
    optional: entry.optional,
    ...(entry.default !== undefined ? { default: entry.default } : {}),
    ...appliesField(entry.applies),
  };
}

/**
 * Evaluates the authored `environment.vars` record or function once and returns the wire
 * shape, or `null` when the step declares no `vars` (or an empty record).
 * Throws on a static secret, or a static literal on a secret-looking name.
 */
export function normalizeEnv<TInput>(
  fn: EnvFn<TInput> | EnvRecord | undefined,
): EnvVarsInput | null {
  if (!fn) return null;
  const record =
    typeof fn === "function"
      ? fn({ input: createPromptInputProxy<TInput>(["input"]) })
      : fn;
  const specs = Object.entries(record).map(([name, entry]) =>
    toEnvVarSpec(name, entry),
  );
  return specs.length > 0 ? specs : null;
}
