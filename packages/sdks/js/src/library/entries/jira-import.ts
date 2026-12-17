import { z } from "zod";
import { defineAutomation } from "../../automations/define-automation";
import { Env } from "../../definitions/steps/env";
import { managedConnectionNameSchema } from "../../managed-connections";
import { defineLibraryEntry } from "../define-library-entry";
import {
  DEFAULT_JIRA_IMPORT_CRON,
  jiraIssueImport,
} from "../jira/jira-issue-import";
import type { JiraAuth } from "../jira/auth";
import { importScheduleOptions, nonEmptyLabels } from "./import-options";

/**
 * Options are plain JSON, so a setup can store them: an API token is named
 * by the project secret that holds it, or by the key connection that sends it.
 */
const jiraImportOptions = z.strictObject({
  /** The Jira Cloud site, e.g. `https://acme.atlassian.net`. */
  site: z.url({ protocol: /^https$/ }),
  /** Jira project keys, e.g. `["ABC"]`. */
  projectKeys: z.tuple([z.string()], z.string()),
  /** Defaults to the project's `atlassian` connection. */
  auth: z
    .union([
      z.strictObject({
        type: z.literal("oauth"),
        connection: managedConnectionNameSchema.optional(),
      }),
      z.strictObject({
        type: z.literal("apiKey"),
        email: z.string().trim().min(1),
        /** The project secret holding the API token. */
        tokenSecret: z.string().min(1),
      }),
      z.strictObject({
        type: z.literal("apiKey"),
        /** A key connection to the Atlassian MCP server; the server sends its header. */
        connection: managedConnectionNameSchema,
      }),
    ])
    .optional(),
  labels: nonEmptyLabels.optional(),
  firstSyncHorizonDays: z.int().positive().optional(),
  ...importScheduleOptions,
});

function jiraAuth(
  auth: z.output<typeof jiraImportOptions>["auth"],
): JiraAuth | undefined {
  if (auth?.type !== "apiKey" || "connection" in auth) return auth;
  return {
    type: "apiKey",
    email: auth.email,
    token: Env.secret(auth.tokenSecret),
  };
}

/** Imports a Jira site's issues as `jira` work items on a schedule. */
export const jiraImportEntry = defineLibraryEntry({
  publisher: "scarn",
  key: "jira-import",
  name: "Jira import",
  pitch:
    "Keeps your Jira issues in the project as work items, refreshed every few minutes.",
  descriptionMarkdown: `\
A code step that imports a Jira site's issues for the project keys you pick as \`jira\` work items, keyed by issue key, and a project automation that runs it on a schedule (every 5 minutes unless you set \`cron\`).

It signs in with the project's **Atlassian** connection unless you give it an Atlassian account's email and the project secret that holds its API token, or a key connection to the Atlassian MCP server (\`auth: { type: "apiKey", connection }\`), which keeps the token off workers. Imports arrive only while a worker for the project is online.
`,
  tags: ["import", "jira"],
  defaultBaseKey: "jira-import",
  options: jiraImportOptions,
  exampleOptions: {
    site: "https://acme.atlassian.net",
    projectKeys: ["ABC"],
  },
  build: (options, { baseKey, key }) => {
    const auth = jiraAuth(options.auth);
    const step = jiraIssueImport({
      key: key("import"),
      site: options.site,
      projectKeys: options.projectKeys,
      ...(auth !== undefined ? { auth } : {}),
      ...(options.labels !== undefined ? { labels: options.labels } : {}),
      ...(options.firstSyncHorizonDays !== undefined
        ? { firstSyncHorizonDays: options.firstSyncHorizonDays }
        : {}),
    });
    const automation = defineAutomation({
      key: baseKey,
      title: "Jira import",
      scope: "project",
      rules: [
        jiraIssueImport.schedule(step, {
          cron: options.cron ?? DEFAULT_JIRA_IMPORT_CRON,
          ...(options.timezone !== undefined
            ? { timezone: options.timezone }
            : {}),
        }),
      ],
    });
    return { steps: [step], automation };
  },
});
