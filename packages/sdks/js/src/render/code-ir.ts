/**
 * A tiny code IR for the custom setup renderer: the same tree is printed as
 * TypeScript source and evaluated in-process, so what the renderer checks is
 * exactly what the written file does.
 */
export type Expr =
  | { readonly t: "json"; readonly value: unknown }
  | { readonly t: "ref"; readonly name: string; readonly module: string }
  | { readonly t: "local"; readonly name: string }
  | { readonly t: "member"; readonly object: Expr; readonly prop: string }
  | {
      readonly t: "call";
      readonly callee: Expr;
      readonly args: readonly Expr[];
    }
  | {
      readonly t: "object";
      readonly entries: readonly (readonly [string, Expr])[];
    }
  | { readonly t: "array"; readonly items: readonly Expr[] }
  | { readonly t: "arrow"; readonly body: Expr };

// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
export const json = (value: unknown): Expr => ({ t: "json", value });
export const ref = (module: string, name: string): Expr => ({
  t: "ref",
  name,
  module,
});
export const local = (name: string): Expr => ({ t: "local", name });
export const member = (object: Expr, ...props: string[]): Expr =>
  props.reduce<Expr>(
    (acc, prop) => ({ t: "member", object: acc, prop }),
    object,
  );
export const call = (callee: Expr, ...args: Expr[]): Expr => ({
  t: "call",
  callee,
  args,
});
export const array = (items: readonly Expr[]): Expr => ({ t: "array", items });
export const arrow = (body: Expr): Expr => ({ t: "arrow", body });

/** An object literal; `undefined` entries are left out. */
export function object(entries: Record<string, Expr | undefined>): Expr {
  return {
    t: "object",
    entries: Object.entries(entries).filter(
      (entry): entry is [string, Expr] => entry[1] !== undefined,
    ),
  };
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

function propertyKey(key: string): string {
  return IDENT.test(key) ? key : JSON.stringify(key);
}

/** `expr` as source, continuation lines indented by `indent`. */
export function print(expr: Expr, indent = ""): string {
  const inner = `${indent}  `;
  switch (expr.t) {
    case "json":
      return (
        (JSON.stringify(expr.value, null, 2) as string | undefined) ??
        "undefined"
      ).replaceAll("\n", `\n${indent}`);
    case "ref":
    case "local":
      return expr.name;
    case "member":
      return IDENT.test(expr.prop)
        ? `${print(expr.object, indent)}.${expr.prop}`
        : `${print(expr.object, indent)}[${JSON.stringify(expr.prop)}]`;
    case "call":
      return `${print(expr.callee, indent)}(${expr.args.map((arg) => print(arg, indent)).join(", ")})`;
    case "object":
      if (expr.entries.length === 0) return "{}";
      return `{\n${expr.entries
        .map(
          ([key, value]) =>
            `${inner}${propertyKey(key)}: ${print(value, inner)},\n`,
        )
        .join("")}${indent}}`;
    case "array":
      if (expr.items.length === 0) return "[]";
      return `[\n${expr.items
        .map((item) => `${inner}${print(item, inner)},\n`)
        .join("")}${indent}]`;
    case "arrow":
      return `() => (${print(expr.body, indent)})`;
  }
}

/** The `ref`s `expr` uses, as `module -> names`. */
export function collectImports(
  expr: Expr,
  into: Map<string, Set<string>> = new Map(),
): Map<string, Set<string>> {
  switch (expr.t) {
    case "ref": {
      const names = into.get(expr.module) ?? new Set<string>();
      names.add(expr.name);
      into.set(expr.module, names);
      break;
    }
    case "member":
      collectImports(expr.object, into);
      break;
    case "call":
      collectImports(expr.callee, into);
      for (const arg of expr.args) collectImports(arg, into);
      break;
    case "object":
      for (const [, value] of expr.entries) collectImports(value, into);
      break;
    case "array":
      for (const item of expr.items) collectImports(item, into);
      break;
    case "arrow":
      collectImports(expr.body, into);
      break;
    case "json":
    case "local":
      break;
  }
  return into;
}

export type Scope = {
  /** An imported binding's value, by module and name. */
  readonly resolve: (module: string, name: string) => unknown;
  readonly locals: ReadonlyMap<string, unknown>;
};

/** Runs `expr` in-process, the way the printed source would. */
export function evaluate(expr: Expr, scope: Scope): unknown {
  switch (expr.t) {
    case "json":
      return structuredClone(expr.value);
    case "ref":
      return scope.resolve(expr.module, expr.name);
    case "local":
      if (!scope.locals.has(expr.name)) {
        throw new Error(`"${expr.name}" is not defined`);
      }
      return scope.locals.get(expr.name);
    case "member":
      return (evaluate(expr.object, scope) as Record<string, unknown>)[
        expr.prop
      ];
    case "call": {
      const args = expr.args.map((arg) => evaluate(arg, scope));
      if (expr.callee.t === "member") {
        const target = evaluate(expr.callee.object, scope) as Record<
          string,
          (...a: unknown[]) => unknown
        >;
        const fn = target[expr.callee.prop];
        if (typeof fn !== "function") {
          throw new Error(`${print(expr.callee)} is not a function`);
        }
        return fn.apply(target, args);
      }
      const fn = evaluate(expr.callee, scope);
      if (typeof fn !== "function") {
        throw new Error(`${print(expr.callee)} is not a function`);
      }
      return (fn as (...a: unknown[]) => unknown)(...args);
    }
    case "object":
      return Object.fromEntries(
        expr.entries.map(([key, value]) => [key, evaluate(value, scope)]),
      );
    case "array":
      return expr.items.map((item) => evaluate(item, scope));
    case "arrow":
      return () => evaluate(expr.body, scope);
  }
}
