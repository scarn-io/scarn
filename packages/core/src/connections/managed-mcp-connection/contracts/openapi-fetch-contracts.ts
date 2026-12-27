import { z } from "zod";

/**
 * `POST /projects/:projectId/http-connections/openapi-fetch` (ADR 0040,
 * decision 20): the web app's OpenAPI import reads a spec at a URL through
 * Scarn, since most hosts don't allow a browser to read them cross-origin.
 * The server only fetches; the browser parses and imports the text.
 */
export const fetchOpenApiSpecSchema = z
  .object({
    /** The spec's public https URL. */
    url: z.string().min(1).max(2048),
  })
  .strict();

export type FetchOpenApiSpecInput = z.input<typeof fetchOpenApiSpecSchema>;

export const openApiSpecTextSchema = z.object({
  /** The URL fetched. */
  url: z.string(),
  /** The response body as text: JSON or YAML, not checked. */
  text: z.string(),
});

export type OpenApiSpecTextContract = z.infer<typeof openApiSpecTextSchema>;
