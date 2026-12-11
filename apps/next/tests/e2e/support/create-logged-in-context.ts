import type { Browser, BrowserContext, Page, TestInfo } from "@playwright/test";
import { secondUser } from "./auth-state";

export const apiHarUrlFilter = /\/api(?:\/|$)/;

/**
 * Opens a context signed in as the shared second user, from the session
 * `auth.setup.ts` saved — for specs where someone other than the dev user
 * (the project owner) has to act.
 */
export const createSecondUserContext = async (
  browser: Browser,
  options?: { harFileName?: string; testInfo?: TestInfo },
): Promise<{
  context: BrowserContext;
  page: Page;
}> => {
  const harOptions =
    options?.harFileName && options.testInfo
      ? {
          recordHar: {
            path: options.testInfo.outputPath(options.harFileName),
            content: "attach" as const,
            mode: "full" as const,
            urlFilter: apiHarUrlFilter,
          },
        }
      : {};

  const context = await browser.newContext({
    ...harOptions,
    storageState: secondUser.storageStatePath,
  });
  const page = await context.newPage();
  return { context, page };
};
