import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectIntegrations, projects } from "@scarn/core/lib/db/schema";
import {
  integrationChatConfigSource,
  PROJECT_CHAT_CONFIG_SOURCE,
} from "@scarn/core/conversations/chat-config/domain/chat-concurrency";

/** The named group the project's chat defaults join, or null. */
const chatDefaultsGroup = sql<
  string | null
>`${projects.chatDefaultsJson} #>> '{concurrency,group}'`;

/** The named group a Slack integration's settings join, or null. */
const slackSettingsGroup = sql<
  string | null
>`${projectIntegrations.settingsJson} #>> '{concurrency,group}'`;

/**
 * The chat configs of the project that join a named group, by group name:
 * the project's chat defaults (`project`) and its Slack integrations'
 * settings (`integration:<id>`).
 */
export const chatConfigGroupNames = async (
  db: DbExecutor,
  projectId: UuidV7,
): Promise<{ name: string; source: string }[]> => {
  const defaults = await db
    .select({ name: chatDefaultsGroup })
    .from(projects)
    .where(and(eq(projects.id, projectId), isNotNull(chatDefaultsGroup)));
  const integrations = await db
    .select({ id: projectIntegrations.id, name: slackSettingsGroup })
    .from(projectIntegrations)
    .where(
      and(
        eq(projectIntegrations.projectId, projectId),
        eq(projectIntegrations.kind, "slack"),
        isNotNull(slackSettingsGroup),
      ),
    )
    .orderBy(asc(projectIntegrations.id));
  return [
    ...defaults.map((row) => ({
      name: row.name,
      source: PROJECT_CHAT_CONFIG_SOURCE,
    })),
    ...integrations.map((row) => ({
      name: row.name,
      source: integrationChatConfigSource(row.id),
    })),
  ].filter((row): row is { name: string; source: string } => row.name !== null);
};

/** The chat config sources of the project that join the group `name`. */
export const chatConfigsJoiningGroup = async (
  db: DbExecutor,
  projectId: UuidV7,
  name: string,
): Promise<string[]> =>
  (await chatConfigGroupNames(db, projectId))
    .filter((row) => row.name === name)
    .map((row) => row.source);
