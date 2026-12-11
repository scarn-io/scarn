import { resolve } from "node:path";

/**
 * The two signed-in users every spec shares. `auth.setup.ts` signs each in
 * once and saves its session; the `chromium` project starts every page as the
 * dev user, and `createSecondUserContext` opens a context as the second user.
 * Specs keep their data apart by creating their own project.
 */
export const devUser = {
  email: "e2e-dev-user@scarn.local",
  storageStatePath: resolve(__dirname, "../.auth/dev-user.json"),
};

export const secondUser = {
  email: "e2e-second-user@scarn.local",
  storageStatePath: resolve(__dirname, "../.auth/second-user.json"),
};

/** For specs and contexts that must start signed out. */
export const signedOut = { cookies: [], origins: [] };
