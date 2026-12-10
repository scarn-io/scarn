"use client";

import { useEffect, useState } from "react";
import type { ProjectEnvironment } from "@/components/tasks/use-project-environments";

const storageKey = (projectId: string) =>
  `scarn:new-task-environment:${projectId}`;

function readStored(projectId: string): string | null {
  try {
    return window.localStorage.getItem(storageKey(projectId));
  } catch {
    return null;
  }
}

function writeStored(projectId: string, name: string | null) {
  try {
    if (name === null) window.localStorage.removeItem(storageKey(projectId));
    else window.localStorage.setItem(storageKey(projectId), name);
  } catch {
    // Storage can be unavailable (private mode, quota); the choice just isn't remembered.
  }
}

/**
 * The environment chosen for new Tasks on this project, remembered per
 * project in localStorage. The stored name is read after mount, so the
 * server render and the first client render agree on "Repo default"; a
 * name no longer in `environments` falls back to the repo default.
 */
export function useRememberedEnvironment(
  projectId: string,
  environments: ProjectEnvironment[],
): [string | null, (name: string | null) => void] {
  const [stored, setStored] = useState<string | null>(null);
  useEffect(() => {
    setStored(readStored(projectId));
  }, [projectId]);

  const choose = (name: string | null) => {
    setStored(name);
    writeStored(projectId, name);
  };
  const current =
    stored !== null && environments.some(({ name }) => name === stored)
      ? stored
      : null;
  return [current, choose];
}
