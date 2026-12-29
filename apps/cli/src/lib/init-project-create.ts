import * as clack from "@clack/prompts";
import type { createScarnClient } from "@scarn/sdk";
import { stripGitUrlCredentials } from "@scarn/shared-core/git-url";
import { projectConfigRef, writeProjectConfig } from "@scarn/worker";
import { describeApiError } from "./cli-api-client";
import type { BaseReporter } from "./reporter-types";

/**
 * `init`'s second attempt at creating the missing project, for any remote the
 * GitHub App path (`init-project-autocreate.ts`) could not cover: a GitLab or
 * Bitbucket remote, a self-hosted server, or a GitHub repo no installation of
 * the user's covers. After a confirm prompt it calls `POST /projects` with
 * just `{name, gitUrl, origin: "cli_api"}`; the issue tracker is chosen later
 * on the web. A non-interactive terminal, a declined prompt, or an API error
 * (a taken name, an invalid remote) come back as `skipped`, and `init` falls
 * back to the browser hand-off (`init-project-handoff.ts`).
 *
 * The I/O sits behind {@link ProjectCreatePorts} so every branch is
 * unit-testable without a terminal or a network.
 */

export interface CreatedProject {
  projectId: string;
  slug: string;
  ownerUsername: string | null;
}

export type CreateProjectResult =
  | { status: "created"; project: CreatedProject }
  | { status: "failed"; reason: string };

export interface ProjectCreatePorts {
  /** Ask the user a yes/no question; `false` on decline or cancel. */
  confirm(message: string): Promise<boolean>;
  create(input: { name: string; gitUrl: string }): Promise<CreateProjectResult>;
  /** Persist the new project's `owner/slug` ref to `.scarn/scarn.jsonc` at the repo root. */
  writeConfig(project: string): Promise<void>;
}

export type ProjectCreateResult =
  | { status: "created"; projectId: string; project: string }
  | {
      status: "skipped";
      reason: "noninteractive" | "declined" | "create-failed";
    };

export const CREATE_PROJECT_TASK_LABEL = "Creating project…";

export function confirmCreateFromRemoteMessage(
  name: string,
  gitUrl: string,
): string {
  return `Create Scarn project “${name}” from ${gitUrl}?`;
}

export function createdFromRemoteMessage(
  project: string,
  gitUrl: string,
): string {
  return `Created ${project} from ${gitUrl}`;
}

/**
 * Create the project for `remoteUrl` from its plain git URL. Never throws for
 * an expected miss — those come back as `skipped` so `init` can fall back to
 * the browser.
 */
export async function tryCreateProjectFromGitUrl(input: {
  interactive: boolean;
  reporter: BaseReporter;
  remoteUrl: string;
  suggestedName: string;
  ports: ProjectCreatePorts;
}): Promise<ProjectCreateResult> {
  const { interactive, reporter, suggestedName, ports } = input;

  if (!interactive) {
    return { status: "skipped", reason: "noninteractive" };
  }

  const gitUrl = stripGitUrlCredentials(input.remoteUrl);
  const accepted = await ports.confirm(
    confirmCreateFromRemoteMessage(suggestedName, gitUrl),
  );
  if (!accepted) {
    return { status: "skipped", reason: "declined" };
  }

  const task = reporter.startActivity(CREATE_PROJECT_TASK_LABEL);
  const created = await ports.create({ name: suggestedName, gitUrl });
  if (created.status === "failed") {
    task.fail("Could not create the project");
    reporter.warn(
      `Could not create the project automatically (${created.reason}); finishing in the browser instead.`,
    );
    return { status: "skipped", reason: "create-failed" };
  }

  const ref = projectConfigRef({
    name: suggestedName,
    slug: created.project.slug,
    ownerUsername: created.project.ownerUsername,
  });
  await ports.writeConfig(ref);
  task.succeed(createdFromRemoteMessage(ref, gitUrl));
  return {
    status: "created",
    projectId: created.project.projectId,
    project: ref,
  };
}

type ScarnClient = ReturnType<typeof createScarnClient>;

/** Wire the create ports to the SDK, a `clack` confirm, and the repo root. */
export function buildProjectCreatePorts(input: {
  client: ScarnClient;
  repoRoot: string;
}): ProjectCreatePorts {
  const { client, repoRoot } = input;
  return {
    confirm: async (message) => {
      const answer = await clack.confirm({ message, initialValue: true });
      return !clack.isCancel(answer) && answer;
    },
    create: async ({ name, gitUrl }) => {
      const { data, error, response } = await client.projects.createProject({
        body: { name, description: null, gitUrl, origin: "cli_api" },
      });
      if (error !== undefined) {
        return {
          status: "failed",
          reason: `HTTP ${String(response.status)}: ${describeApiError(error)}`,
        };
      }
      return {
        status: "created",
        project: {
          projectId: data.id,
          slug: data.slug,
          ownerUsername:
            typeof data.ownerUsername === "string" ? data.ownerUsername : null,
        },
      };
    },
    writeConfig: (project) => writeProjectConfig(project, repoRoot),
  };
}
