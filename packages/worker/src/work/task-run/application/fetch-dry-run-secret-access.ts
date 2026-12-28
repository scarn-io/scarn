import type { createScarnClient } from "@scarn/sdk";
import type { DryRunSecretAccess } from "./resolve-secret-env";

/**
 * Reads what a dry run needs to predict which secrets a real run would get
 * withheld (plan decision 12): the project's secret list (`secrets:read`,
 * never values) and the caller's own project permissions. Either read failing
 * leaves `access` null with a `note`, so the dry run still runs and reports
 * those secrets as "will request from Scarn" without a prediction.
 */
export type DryRunSecretAccessResult =
  | { access: DryRunSecretAccess; note?: undefined }
  | { access: null; note: string };

const SECRET_VALUES_READ = "secret-values:read";

// eslint-disable-next-line local/no-unknown-parameter-type -- narrows an SDK error body or a caught value
function describeFailure(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const body = error as { message?: unknown; detail?: unknown };
    if (typeof body.detail === "string") return body.detail;
    if (typeof body.message === "string") return body.message;
  }
  return String(error);
}

function unavailable(reason: string): DryRunSecretAccessResult {
  return {
    access: null,
    note: `Could not check which secrets Scarn would withhold (${reason}); a real run may still withhold some.`,
  };
}

export async function fetchDryRunSecretAccess(input: {
  client: ReturnType<typeof createScarnClient>;
  projectId: string;
  userId: string;
}): Promise<DryRunSecretAccessResult> {
  try {
    const [secrets, project] = await Promise.all([
      input.client.projectSecrets.listProjectSecrets({
        path: { projectId: input.projectId },
      }),
      input.client.projects.getProject({
        path: { projectId: input.projectId },
      }),
    ]);
    if (!secrets.data) {
      return unavailable(
        `listing project secrets failed: ${describeFailure(secrets.error)}`,
      );
    }
    if (!project.data) {
      return unavailable(
        `reading your project permissions failed: ${describeFailure(project.error)}`,
      );
    }
    const membership = project.data.memberships.find(
      (entry) => entry.userId === input.userId,
    );
    return {
      access: {
        sendToWorkersByName: Object.fromEntries(
          secrets.data.map((secret) => [secret.name, secret.sendToWorkers]),
        ),
        canReceiveValues:
          membership?.permissions.includes(SECRET_VALUES_READ) ?? false,
      },
    };
  } catch (error) {
    return unavailable(describeFailure(error));
  }
}

/** Fetches at most once per dry run, and only when first asked. */
export function createDryRunSecretAccessLoader(
  input: Parameters<typeof fetchDryRunSecretAccess>[0],
): () => Promise<DryRunSecretAccessResult> {
  let pending: Promise<DryRunSecretAccessResult> | undefined;
  return () => (pending ??= fetchDryRunSecretAccess(input));
}
