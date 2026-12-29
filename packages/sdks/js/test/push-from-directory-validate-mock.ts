/** The push tests' mock of `POST /api/projects/:projectId/definitions/validate`. */

export type DefinitionIssue = {
  kind:
    | "environment"
    | "concurrencyGroup"
    | "connector"
    | "step"
    | "pipeline"
    | "automation";
  key: string;
  path: string;
  code: string;
  message: string;
};

/** The part of a validate request the mock reads. */
type ValidateBatch = {
  environments?: { name: string }[];
  steps?: { key: string; environment?: { kind: string; name?: string } }[];
};

/** A request that writes: anything but a GET or the validate route's POST. */
export const isWrite = (request: { method: string; url: string }): boolean =>
  request.method !== "GET" && !request.url.endsWith("/definitions/validate");

/**
 * The validate route's `STEP_ENVIRONMENT_NOT_FOUND`: a step naming an
 * environment neither in the batch nor stored.
 */
function unknownEnvironmentIssues(
  batch: ValidateBatch,
  stored: ReadonlyMap<string, unknown>,
): DefinitionIssue[] {
  const known = new Set([
    ...stored.keys(),
    ...(batch.environments ?? []).map((environment) => environment.name),
  ]);
  return (batch.steps ?? []).flatMap((step) =>
    step.environment?.kind === "named" &&
    step.environment.name !== undefined &&
    !known.has(step.environment.name)
      ? [
          {
            kind: "step" as const,
            key: step.key,
            path: "/environment",
            code: "STEP_ENVIRONMENT_NOT_FOUND",
            message: `Environment "${step.environment.name}" not found. Publish it before the steps that use it.`,
          },
        ]
      : [],
  );
}

/** The validate route's answer, or undefined for any other request. */
export function validateResponse(
  req: { method: string; url: string; body: unknown },
  stored: ReadonlyMap<string, unknown>,
  options: { validateIssues?: readonly DefinitionIssue[] },
): Response | undefined {
  if (
    req.method !== "POST" ||
    !/^\/api\/projects\/[^/]+\/definitions\/validate$/.test(
      new URL(req.url).pathname,
    )
  ) {
    return undefined;
  }
  const issues = [
    ...unknownEnvironmentIssues(req.body as ValidateBatch, stored),
    ...(options.validateIssues ?? []),
  ];
  return new Response(JSON.stringify({ valid: issues.length === 0, issues }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
