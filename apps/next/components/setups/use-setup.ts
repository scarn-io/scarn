"use client";

import { useCallback, useEffect, useState } from "react";
import { parseUuidV7, type SetupContract } from "@scarn/api/frontend-contracts";
import { setupSchema } from "@scarn/core/pipeline-definitions/setup/contracts/setup-contracts";
import { apiErrorStatus, parseApiError } from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";

export type SetupState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "loaded"; setup: SetupContract };

/** The project's setup routes, from the browser API client. */
export const setupsApi = (projectId: string) =>
  getBrowserScarnApiClient().api.projects({ projectId: parseUuidV7(projectId) })
    .setups;

/**
 * The live setup with base key `setupKey`, from
 * `GET /projects/:projectId/setups/by-key/:key`. `replace` puts a setup an
 * action returned in place.
 */
export function useSetup(
  projectId: string,
  setupKey: string,
): { state: SetupState; replace: (setup: SetupContract) => void } {
  const [state, setState] = useState<SetupState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    unwrapTreatyResponse(setupsApi(projectId)["by-key"]({ key: setupKey }).get())
      .then((data) => {
        if (cancelled) return;
        const parsed = setupSchema.safeParse(data);
        setState(
          parsed.success
            ? { status: "loaded", setup: parsed.data }
            : { status: "error", message: "Received an invalid setup" },
        );
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        if (cancelled) return;
        setState(
          apiErrorStatus(error) === 404
            ? { status: "notFound" }
            : {
                status: "error",
                message: parseApiError(error, "Couldn't load the setup."),
              },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, setupKey]);

  const replace = useCallback((setup: SetupContract) => {
    setState({ status: "loaded", setup });
  }, []);

  return { state, replace };
}
