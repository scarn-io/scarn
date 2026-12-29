/**
 * Helpers that build SDK values whose public types carry type-only parts:
 * brand symbols (`declare const xBrand: unique symbol`) and `__`-prefixed
 * phantom fields. No runtime value can hold those, so these check the value
 * against the rest of the type instead of casting it unchecked.
 */
import type { TAG } from "./brands";

type PhantomKey<K> = K extends typeof TAG
  ? never
  : K extends symbol
    ? K
    : K extends `__${string}`
      ? K
      : never;

/** `T` without its type-only keys: the part a runtime value really carries. */
export type RuntimeShape<T> = {
  [K in keyof T as [PhantomKey<K>] extends [never] ? K : never]: T[K];
};

/** Gives `value` the branded type `T`, once it matches `T`'s runtime shape. */
export function brand<T>(value: RuntimeShape<T>): T {
  return value as T;
}

/**
 * Defines `hidden`'s entries on `target` as non-enumerable properties and
 * returns `target` typed with them.
 */
export function withHidden<T extends object, H extends object>(
  target: T,
  hidden: H,
): T & H {
  for (const [key, value] of Object.entries(hidden) as [string, unknown][]) {
    Object.defineProperty(target, key, { value, enumerable: false });
  }
  return target as T & H;
}
