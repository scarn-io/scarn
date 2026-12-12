"use client";

import { useEffect, useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  libraryEntryListSchema,
  type LibraryEntryContract,
} from "@scarn/core/pipeline-definitions/library/contracts/library-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";

/** A library entry the builder can open: it has a bundle to draw. */
export type OpenableLibraryEntry = LibraryEntryContract & {
  bundle: NonNullable<LibraryEntryContract["bundle"]>;
};

export type LibraryState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; entries: LibraryEntryContract[] };

export const STARTER_TAG = "starter";

export const isOpenable = (
  entry: LibraryEntryContract,
): entry is OpenableLibraryEntry => entry.openable && entry.bundle !== null;

const isStarter = (entry: LibraryEntryContract) =>
  entry.tags.includes(STARTER_TAG);

/** The entries in the order the start screen lists them: starters first, then the catalog's order. */
export function libraryOrder(
  entries: LibraryEntryContract[],
): LibraryEntryContract[] {
  return [...entries.filter(isStarter), ...entries.filter((e) => !isStarter(e))];
}

/** Every tag the entries carry, `starter` first, then alphabetical. */
export function libraryTags(entries: LibraryEntryContract[]): string[] {
  const tags = [...new Set(entries.flatMap((entry) => entry.tags))].sort();
  return tags.includes(STARTER_TAG)
    ? [STARTER_TAG, ...tags.filter((tag) => tag !== STARTER_TAG)]
    : tags;
}

/** The openable entry with this ref, once the library has loaded. */
export function findOpenable(
  library: LibraryState,
  ref: string | null,
): OpenableLibraryEntry | null {
  if (library.status !== "loaded" || ref === null) return null;
  const entry = library.entries.find((each) => each.ref === ref);
  return entry !== undefined && isOpenable(entry) ? entry : null;
}

/** The entry with this ref, openable or not, once the library has loaded. */
export function findLibraryEntry(
  library: LibraryState,
  ref: string,
): LibraryEntryContract | null {
  if (library.status !== "loaded") return null;
  return library.entries.find((each) => each.ref === ref) ?? null;
}

/**
 * The project's library, from `GET /projects/:projectId/library`: every
 * catalog entry, `starter`-tagged ones first.
 */
export function useLibrary(projectId: string): LibraryState {
  const [state, setState] = useState<LibraryState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    unwrapTreatyResponse(
      getBrowserScarnApiClient()
        .api.projects({ projectId: parseUuidV7(projectId) })
        .library.get(),
    )
      .then((data) => {
        if (cancelled) return;
        const parsed = libraryEntryListSchema.safeParse(data);
        setState(
          parsed.success
            ? { status: "loaded", entries: libraryOrder(parsed.data) }
            : { status: "error", message: "Received an invalid library" },
        );
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          message:
            error instanceof Error ? error.message : "Failed to load the library",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return state;
}
