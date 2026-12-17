/**
 * Git config passed to one git command through `GIT_CONFIG_COUNT`,
 * `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>` (`git-config(1)`), so a
 * credential reaches git without touching argv, a config file or the URL.
 */
export type GitConfigEntry = { key: string; value: string };

type Env = Record<string, string | undefined>;

/**
 * The `GIT_CONFIG_*` variables that add `entries` after any the base
 * environment already carries, so the caller's own entries keep applying.
 * Empty when there is nothing to add.
 */
export function gitConfigEnvEntries(
  base: Env,
  entries: readonly GitConfigEntry[],
): Record<string, string> {
  if (entries.length === 0) {
    return {};
  }
  const existing = Number.parseInt(base["GIT_CONFIG_COUNT"] ?? "", 10);
  const start = Number.isInteger(existing) && existing > 0 ? existing : 0;
  const env: Record<string, string> = {
    GIT_CONFIG_COUNT: String(start + entries.length),
  };
  entries.forEach((entry, offset) => {
    const index = String(start + offset);
    env[`GIT_CONFIG_KEY_${index}`] = entry.key;
    env[`GIT_CONFIG_VALUE_${index}`] = entry.value;
  });
  return env;
}
