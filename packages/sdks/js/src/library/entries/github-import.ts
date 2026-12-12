import { z } from "zod";
import { defineAutomation } from "../../automations/define-automation";
import { Env } from "../../definitions/steps/env";
import { defineLibraryEntry } from "../define-library-entry";
import {
  DEFAULT_GITHUB_IMPORT_CRON,
  githubIssueImport,
} from "../github/github-issue-import";
import { importScheduleOptions, nonEmptyLabels } from "./import-options";

/**
 * Options are plain JSON, so a setup can store them: the token is named by
 * the project secret that holds it.
 */
const githubImportOptions = z.strictObject({
  /** Repos as `owner/repo`. */
  repos: z.tuple([z.string()], z.string()),
  /** The project secret holding a token with read access to the repos' issues. */
  tokenSecret: z.string().min(1),
  labels: nonEmptyLabels.optional(),
  firstSyncHorizonDays: z.int().positive().optional(),
  ...importScheduleOptions,
});

/** Imports GitHub repos' issues as `github` work items on a schedule. */
export const githubImportEntry = defineLibraryEntry({
  publisher: "scarn",
  key: "github-import",
  name: "GitHub import",
  pitch:
    "Keeps your GitHub issues in the project as work items, refreshed every few minutes.",
  descriptionMarkdown: `\
A code step that imports the issues of the repos you pick as \`github\` work items, keyed \`owner/repo#123\`, and a project automation that runs it on a schedule (every 5 minutes unless you set \`cron\`).

It reads GitHub with a token saved as a project secret: a fine-grained token with Issues: read on the repos. Imports arrive only while a worker for the project is online.
`,
  tags: ["import", "github"],
  defaultBaseKey: "github-import",
  options: githubImportOptions,
  exampleOptions: {
    repos: ["acme/web"],
    tokenSecret: "GITHUB_TOKEN",
  },
  build: (options, { baseKey, key }) => {
    const step = githubIssueImport({
      key: key("import"),
      repos: options.repos,
      auth: { type: "apiKey", token: Env.secret(options.tokenSecret) },
      ...(options.labels !== undefined ? { labels: options.labels } : {}),
      ...(options.firstSyncHorizonDays !== undefined
        ? { firstSyncHorizonDays: options.firstSyncHorizonDays }
        : {}),
    });
    const automation = defineAutomation({
      key: baseKey,
      title: "GitHub import",
      scope: "project",
      rules: [
        githubIssueImport.schedule(step, {
          cron: options.cron ?? DEFAULT_GITHUB_IMPORT_CRON,
          ...(options.timezone !== undefined
            ? { timezone: options.timezone }
            : {}),
        }),
      ],
    });
    return { steps: [step], automation };
  },
});
