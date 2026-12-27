import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { CoreError, CoreValidationError } from "@scarn/core/lib/errors";
import {
  fetchOpenApiSpecSchema,
  type FetchOpenApiSpecInput,
  type OpenApiSpecTextContract,
} from "../contracts/openapi-fetch-contracts";

/** Why a spec couldn't be read; `blocked` means nothing was sent. */
export type OpenApiSpecFetchFailure =
  | "blocked"
  | "unreachable"
  | "redirect"
  | "timeout"
  | "too_large"
  | "status"
  | "network";

export type OpenApiSpecFetchOutcome =
  | { ok: true; text: string }
  | { ok: false; failure: OpenApiSpecFetchFailure; status?: number };

/** Reads one public https URL with a size cap and a timeout. */
export interface OpenApiSpecFetcher {
  readonly maxBytes: number;
  fetch(url: string): Promise<OpenApiSpecFetchOutcome>;
}

export type FetchOpenApiSpecDeps = {
  userAuthz: UserAuthorizationService;
  openApiSpecFetcher: OpenApiSpecFetcher;
};

const invalidUrl = (message: string) =>
  new CoreValidationError(message, "OPENAPI_SPEC_URL_INVALID");

const unavailable = (message: string) =>
  new CoreError({ code: "OPENAPI_SPEC_UNAVAILABLE", message, status: 502 });

const mebibytes = (bytes: number) =>
  `${String(Math.round((bytes / (1024 * 1024)) * 10) / 10)} MiB`;

/**
 * Fetches an OpenAPI spec's text for the web app's import (ADR 0040,
 * decision 20), which can't read most spec URLs itself because of CORS.
 * Only a public https URL is fetched, without cookies or credentials, with
 * redirects refused, through the same outbound guard as connections. The
 * body is returned as text; nothing is parsed or stored. Needs
 * `settings:write`, like saving the connection the spec is for; a
 * non-member gets the same 404 as a missing project.
 *
 * 422 `OPENAPI_SPEC_URL_INVALID` for a URL that isn't public https, 422
 * `OPENAPI_SPEC_TOO_LARGE` past the size cap, 502 `OPENAPI_SPEC_UNAVAILABLE`
 * when the host can't be reached, redirects, times out or answers non-2xx.
 */
export const fetchOpenApiSpec = async (
  input: { projectId: UuidV7; body: FetchOpenApiSpecInput },
  deps: FetchOpenApiSpecDeps,
): Promise<OpenApiSpecTextContract> => {
  const membership = await deps.userAuthz.requireProjectMember(input.projectId);
  if (!membership.permissions.includes("settings:write")) {
    throw new CoreError({
      code: "PROJECT_FORBIDDEN",
      message: "You do not have the settings:write permission on this project",
      status: 403,
      meta: { permission: "settings:write" },
    });
  }
  const { url } = fetchOpenApiSpecSchema.parse(input.body);
  const parsed = URL.parse(url);
  if (
    parsed === null ||
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    throw invalidUrl("The spec URL must be an https URL without credentials.");
  }
  const outcome = await deps.openApiSpecFetcher.fetch(parsed.href);
  if (outcome.ok) return { url: parsed.href, text: outcome.text };
  switch (outcome.failure) {
    case "blocked":
      throw invalidUrl("The spec URL must point at a public host.");
    case "too_large":
      throw new CoreValidationError(
        `The spec is larger than ${mebibytes(deps.openApiSpecFetcher.maxBytes)}. Download it and upload the file instead.`,
        "OPENAPI_SPEC_TOO_LARGE",
      );
    case "redirect":
      throw unavailable(
        "The spec URL redirects; redirects aren't followed. Use the URL it redirects to.",
      );
    case "timeout":
      throw unavailable("The spec URL took too long to answer.");
    case "status":
      throw unavailable(
        `The spec URL answered HTTP ${String(outcome.status ?? 0)}.`,
      );
    case "unreachable":
    case "network":
      throw unavailable("The spec URL couldn't be reached.");
  }
};
