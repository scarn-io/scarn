import type { Page } from "@playwright/test";
import type { ProjectRouteLocation } from "../models/pages/project-route";

/**
 * Creates test data through `/api` with this page's session, for specs whose
 * subject is not the form that would otherwise create it. Like
 * `seed-pending-comment-draft.ts`, it runs over `page.request`, the one HTTP
 * client that shares the browser session's cookies.
 */
export const apiPost = async <T = Record<string, unknown>>(
  page: Page,
  path: string,
  data: Record<string, unknown>,
): Promise<T> => {
  const response = await page.request.post(`/api${path}`, { data });
  if (!response.ok()) {
    throw new Error(
      `POST ${path} failed (${String(response.status())}): ${await response.text()}`,
    );
  }
  return (await response.json()) as T;
};

export type SeededProject = {
  id: string;
  location: ProjectRouteLocation;
};

/** Each call makes a project on its own repo URL, so specs never collide. */
export const createProject = async (
  page: Page,
  { name, description }: { name: string; description: string },
): Promise<SeededProject> => {
  const created = await apiPost<{ id: string }>(page, "/projects", {
    name,
    description,
    gitUrl: `https://github.com/example/e2e-${crypto.randomUUID()}`,
  });
  // The create response leaves `ownerUsername` unresolved; a read fills it in.
  const response = await page.request.get(`/api/projects/${created.id}`);
  const project = (await response.json()) as {
    slug: string;
    ownerUsername: string | null;
  };
  if (!response.ok() || !project.ownerUsername) {
    throw new Error(`Expected an owner username on project ${created.id}`);
  }
  return {
    id: created.id,
    location: { username: project.ownerUsername, projectSlug: project.slug },
  };
};

/** A native work item, with the body the new-work-item form sends. */
export const createWorkItem = async (
  page: Page,
  {
    projectId,
    title,
    description,
  }: { projectId: string; title: string; description: string },
): Promise<{ id: string }> => {
  return await apiPost<{ id: string }>(page, "/work-items", {
    projectId,
    platform: "scarn",
    platformId: null,
    platformKey: `e2e-${crypto.randomUUID()}`,
    url: null,
    title,
    description,
    sourceCreatedAt: null,
    sourceUpdatedAt: null,
    fields: null,
  });
};

export const createProjectInvite = async (
  page: Page,
  projectId: string,
  invite:
    | { restriction: "specific_email"; email: string; role: "write" }
    | { restriction: "any_authenticated_user"; role: "write" },
): Promise<{ inviteUrl: string }> =>
  await apiPost<{ inviteUrl: string }>(
    page,
    `/projects/${projectId}/invites`,
    invite,
  );
