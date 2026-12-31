/**
 * Preloaded before every worker test file (see bunfig.toml).
 *
 * A Scarn devcontainer, such as the one PR CI runs in, sets command-scoped git
 * config that rewrites SSH URLs to HTTPS and blocks pushes. Tests run real git
 * against local repos, so they must not inherit it. Without the count, git
 * ignores the `GIT_CONFIG_KEY_n` and `GIT_CONFIG_VALUE_n` entries.
 */
delete process.env["GIT_CONFIG_COUNT"];
