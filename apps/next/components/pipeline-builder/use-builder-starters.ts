"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  starterSchema,
  type StarterContract,
} from "@scarn/core/pipeline-definitions/starters/contracts/starter-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";

const startersSchema = z.array(starterSchema);

export type BuilderStarter = StarterContract;

export type BuilderStartersState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; starters: BuilderStarter[] };

/** The starters a member can begin a pipeline from, from `GET /projects/:projectId/builder/starters`. */
export function useBuilderStarters(projectId: string): BuilderStartersState {
  const [state, setState] = useState<BuilderStartersState>({
    status: "loading",
  });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    unwrapTreatyResponse(
      getBrowserScarnApiClient()
        .api.projects({ projectId: parseUuidV7(projectId) })
        .builder.starters.get(),
    )
      .then((data) => {
        if (cancelled) return;
        const parsed = startersSchema.safeParse(data);
        setState(
          parsed.success
            ? { status: "loaded", starters: parsed.data }
            : { status: "error", message: "Received invalid starters" },
        );
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          message:
            error instanceof Error ? error.message : "Failed to load starters",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return state;
}
