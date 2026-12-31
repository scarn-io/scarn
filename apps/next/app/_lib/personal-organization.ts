import { findPersonalOrganizationId, getDb } from "@scarn/identity";

/**
 * The organization behind the profile menu's "Organization usage" link. It is
 * always the viewer's own personal organization, never the owner of the project
 * on screen, whose usage the viewer may not be allowed to read.
 */
export async function getPersonalOrganizationId(userId: string) {
  return await findPersonalOrganizationId(getDb(), userId);
}
