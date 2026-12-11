/**
 * `bun run --filter @scarn/local-dev test-db:prune`: drops the per-checkout
 * test databases (`scarn_test_*`) whose recorded repo root no longer exists
 * on disk, i.e. those left behind by deleted worktrees.
 *
 * It only attaches to already running test Postgres containers and never
 * starts one. It keeps the current checkout's database, databases without a
 * recorded repo root (created before the root was stored, or pinned with
 * `SCARN_TEST_DB_NAME`), and the legacy shared `scarn_test` database, which
 * checkouts on older branches may still be using.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  connect,
  DATABASE_NAME,
  DATABASE_NAME_PREFIX,
  POSTGRES_IMAGE,
  STATE_TABLE,
} from "./index";

const log = (message: string) => {
  process.stdout.write(`${message}\n`);
};

const docker = (args: string[]): string | undefined => {
  const result = spawnSync("docker", args, { encoding: "utf8" });
  return result.error || result.status !== 0 ? undefined : result.stdout;
};

const runningContainerPorts = (): string[] => {
  const ids =
    docker([
      "ps",
      "--quiet",
      "--filter",
      "label=org.testcontainers=true",
      "--filter",
      `ancestor=${POSTGRES_IMAGE}`,
    ]) ?? "";
  return ids
    .split("\n")
    .filter(Boolean)
    .flatMap((id) => {
      const mapping = docker(["port", id, "5432/tcp"])?.split("\n")[0];
      const port = mapping?.split(":").at(-1)?.trim();
      return port ? [port] : [];
    });
};

const urlFor = (port: string, databaseName: string): string =>
  `postgres://postgres:postgres@localhost:${port}/${databaseName}`;

const recordedRepoRoot = async (url: string): Promise<string | undefined> => {
  const client = await connect(url, { connectionTimeoutMillis: 2_000 });
  try {
    const { rows } = await client.query<{ repo_root: string | null }>(
      `SELECT repo_root FROM ${STATE_TABLE}`,
    );
    return rows[0]?.repo_root ?? undefined;
  } catch {
    return undefined;
  } finally {
    await client.end().catch(() => {});
  }
};

const pruneContainer = async (port: string): Promise<void> => {
  const admin = await connect(urlFor(port, "postgres"));
  try {
    const { rows } = await admin.query<{ datname: string }>(
      "SELECT datname FROM pg_database ORDER BY datname",
    );
    for (const { datname } of rows) {
      if (!datname.startsWith(DATABASE_NAME_PREFIX)) continue;
      if (datname === DATABASE_NAME) continue;
      const repoRoot = await recordedRepoRoot(urlFor(port, datname));
      if (!repoRoot) {
        log(`[test-db] keeping ${datname}: no recorded repo root`);
        continue;
      }
      if (existsSync(repoRoot)) continue;
      await admin.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
      log(`[test-db] dropped ${datname} (${repoRoot} is gone)`);
    }
  } finally {
    await admin.end();
  }
};

const ports = runningContainerPorts();
if (ports.length === 0) {
  log("[test-db] no running test Postgres container; nothing to prune");
}
for (const port of ports) {
  await pruneContainer(port);
}
