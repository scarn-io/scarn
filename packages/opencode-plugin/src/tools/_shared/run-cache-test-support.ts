/** Test support: a tool's output without its first (freshness) line. */
export function readBody(output: string): string {
  return output.slice(output.indexOf("\n") + 1);
}
