/**
 * The project addressed by `/{username}/{projectSlug}` and who is viewing it,
 * resolved once per request: the project layout and any page beneath it that
 * needs the viewer's membership share this one fetch through React `cache()`.
 */
import { cache } from "react";
import { resolveProjectAccessBySlug } from "@/app/(protected)/projects/_lib/project-work-items-server";
import { getServerSession } from "@/app/_lib/auth";
import { isProjectMember } from "@/app/_lib/project-membership";
import { getScarnApiRequestHeaders } from "@/app/_lib/scarn-api-client";

export const loadProjectViewer = cache(
  async (username: string, projectSlug: string) => {
    const session = await getServerSession();
    const resolution = await resolveProjectAccessBySlug(
      username,
      projectSlug,
      await getScarnApiRequestHeaders(),
    );
    const isMember =
      resolution.status === "ok" &&
      isProjectMember(resolution.project, session?.user.id);
    return { session, resolution, isMember };
  },
);
