/**
 * Flags are declared kebab-case (`--base-url`); yargs' camel-case expansion
 * also fills `argv.baseUrl`. This overload types both keys, so handlers keep
 * reading the camelCase one.
 */
import type { InferredOptionType, Options } from "yargs";

type KebabToCamel<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Head}${Capitalize<KebabToCamel<Tail>>}`
  : S;

declare module "yargs" {
  interface Argv<T = {}> {
    option<K extends `${string}-${string}`, O extends Options>(
      key: K,
      options: O,
    ): Argv<T & { [key in K | KebabToCamel<K>]: InferredOptionType<O> }>;
  }
}
