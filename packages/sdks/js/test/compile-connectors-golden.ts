/**
 * Where the pinned compile output of the connectors in
 * `compile-connectors.test.ts` lives (plan phase 2c). The fixtures were
 * captured from the equivalent `defineMcp` servers, so they pin the wire
 * output connectors must keep.
 */
export const GOLDEN_FIXTURE_DIR = new URL(
  "./fixtures/compile-connectors/",
  import.meta.url,
);
