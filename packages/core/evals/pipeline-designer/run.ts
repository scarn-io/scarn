/**
 * `bun run eval:designer` (in `packages/core`): runs the designer eval
 * against a running Scarn API with a connected machine. See README.md.
 *
 *   SCARN_EVAL_PROJECT_ID=<uuid> bun run eval:designer [case-id ...]
 */
import {
  createApiTokenSource,
  createAuthenticatedFetch,
} from "@scarn/sdk/auth";
import { resolveScarnBaseUrl } from "@scarn/sdk/defaults";
import { loadAuthenticatedSession } from "@scarn/worker";
import { DESIGNER_EVAL_CASES } from "./cases";
import {
  formatRun,
  runCase,
  seedCatalog,
  type DesignerDriver,
} from "./drive-designer";

const print = (line: string) => {
  process.stdout.write(`${line}\n`);
};

const main = async (): Promise<number> => {
  const baseUrl = resolveScarnBaseUrl(process.env["SCARN_EVAL_BASE_URL"]);
  const projectId = process.env["SCARN_EVAL_PROJECT_ID"];
  if (!projectId) {
    console.error("Set SCARN_EVAL_PROJECT_ID to the eval project's id.");
    return 2;
  }
  const authenticated = await loadAuthenticatedSession(baseUrl);
  if (!authenticated) {
    console.error(
      `Not signed in to ${baseUrl}. Run \`scarn auth login\` first.`,
    );
    return 2;
  }
  const fetch = createAuthenticatedFetch(
    createApiTokenSource({
      baseUrl,
      getSessionToken: () => authenticated.profile.accessToken,
    }),
  );
  const driver: DesignerDriver = {
    baseUrl,
    projectId,
    fetch: (url, init) => fetch(url, init),
    sleep: (ms) => Bun.sleep(ms),
    log: print,
  };

  const only = process.argv.slice(2);
  const cases = DESIGNER_EVAL_CASES.filter(
    (entry) => only.length === 0 || only.includes(entry.id),
  );
  for (const catalog of new Set(cases.map((entry) => entry.catalog))) {
    await seedCatalog(driver, catalog);
  }
  let passed = 0;
  for (const entry of cases) {
    try {
      const run = await runCase(driver, entry);
      if (run.passed) passed += 1;
      print(formatRun(run));
    } catch (error) {
      print(`ERROR ${entry.id}: ${String(error)}`);
    }
  }
  print(`\n${String(passed)}/${String(cases.length)} cases passed`);
  return passed === cases.length ? 0 : 1;
};

process.exitCode = await main();
