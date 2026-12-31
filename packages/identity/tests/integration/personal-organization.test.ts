import { describe, expect, test } from "bun:test";
import { getDb } from "@/lib/db";
import {
  ensurePersonalOrganization,
  findPersonalOrganizationId,
} from "@/lib/personal-organization";
import { createTestUserAndSession } from "./helpers/create-test-user-and-session";

describe("findPersonalOrganizationId", () => {
  test("returns null until the user's personal organization exists", async () => {
    const { userId } = await createTestUserAndSession();

    expect(await findPersonalOrganizationId(getDb(), userId)).toBeNull();
  });

  test("returns each user's own personal organization", async () => {
    const pam = await createTestUserAndSession();
    const jim = await createTestUserAndSession();
    const pamOrg = await ensurePersonalOrganization(getDb(), pam);
    const jimOrg = await ensurePersonalOrganization(getDb(), jim);

    expect(await findPersonalOrganizationId(getDb(), pam.userId)).toBe(
      pamOrg.organizationId,
    );
    expect(await findPersonalOrganizationId(getDb(), jim.userId)).toBe(
      jimOrg.organizationId,
    );
  });
});
