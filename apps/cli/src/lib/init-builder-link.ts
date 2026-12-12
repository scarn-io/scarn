/**
 * The link `scarn init` ends on: the project's pipeline builder, opened with
 * `?welcome=1` so the web app greets a project that has just been set up.
 * `project` is the `owner/slug` ref from `.scarn/scarn.jsonc`.
 */
export function buildPipelineBuilderUrl(input: {
  appUrl: string;
  project: string;
}): string {
  const path = input.project
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const url = new URL(`/${path}/pipelines/new`, input.appUrl);
  url.searchParams.set("welcome", "1");
  return url.toString();
}
