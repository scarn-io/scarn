import { z } from "zod";
import { httpOperationSchema } from "@scarn/sdk/connectors";
import { anyJsonObjectSchema } from "@scarn/core/common/contracts/json";
import {
  fieldNameSchema,
  headerNameSchema,
  headerTemplateSchema,
} from "./custom-key-connection-contracts";
import { managedConnectionSecretRefSchema } from "./managed-key-connection-contracts";
import { managedConnectionSchema } from "./managed-connection-contracts";

/**
 * Custom HTTP connections (ADR 0040): `PUT
 * /projects/:projectId/http-connections/:name`. A plain HTTP API the relay
 * serves as MCP: its public https `baseUrl`, the operations served as tools,
 * whether the generic `http_request` tool is offered, and whether only
 * read-only operations are served (on unless turned off). Its key is header
 * and query-string templates whose `{field}` placeholders each name one of
 * the connection's fields, and fields that point at project secrets by
 * name. Or, instead of a key, `oauth`: OAuth 2 settings whose client secret
 * points at a project secret by name. The body never holds a value.
 */

/** A query-string key the key is sent as (e.g. `api_key`). */
const queryKeySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_.\-[\]]+$/u, "must be a query-string key");

const MAX_KEY_TEMPLATES = 20;

/**
 * An HTTP connection's OAuth 2 settings (authorization code with PKCE).
 * Every URL must be public https; they may be on different origins.
 */
export const httpConnectionOAuthSchema = z
  .object({
    /** Where the user is sent to sign in and consent. */
    authorizationUrl: z.string().min(1).max(2048),
    /** Where the code is exchanged and the token refreshed. */
    tokenUrl: z.string().min(1).max(2048),
    /** Where a refresh token is revoked on disconnect; none when absent. */
    revocationUrl: z.string().min(1).max(2048).optional(),
    /** The scopes every sign-in asks for. */
    scopes: z.array(z.string().min(1).max(512)).max(100).default([]),
    /**
     * Extra authorization request parameters (e.g. `{ access_type:
     * "offline" }`); can't set the ones the flow sets itself.
     */
    authorizeParams: z
      .record(z.string().min(1).max(128), z.string().max(2048))
      .refine((params) => Object.keys(params).length <= 20, {
        message: "takes at most 20 parameters",
      })
      .optional(),
    client: z
      .object({
        clientId: z.string().min(1).max(512),
        /** The project secret holding the client secret. */
        clientSecret: managedConnectionSecretRefSchema,
      })
      .strict(),
  })
  .strict();

export const saveHttpConnectionSchema = z
  .object({
    /** Shown in the web app; defaults to the name. */
    label: z.string().trim().min(1).max(200).optional(),
    /** The API's base URL: public https, no query, fragment or credentials. */
    baseUrl: z.string().min(1).max(2048),
    /** The operations served as tools; at most 100. */
    operations: z.array(httpOperationSchema).max(1000),
    /** Whether the generic `http_request` tool is offered. Default `false`. */
    requestTool: z.boolean().default(false),
    /** Whether only read-only operations are listed and called. Default `true`. */
    readOnly: z.boolean().default(true),
    /** Header name → template (e.g. `{ Authorization: "Bearer {token}" }`). */
    headers: z
      .record(headerNameSchema, headerTemplateSchema)
      .refine((headers) => Object.keys(headers).length <= MAX_KEY_TEMPLATES, {
        message: "takes at most 20 headers",
      })
      .default({}),
    /**
     * Query key → template (e.g. `{ api_key: "{key}" }`), for APIs that take
     * the key in the URL. The provider may log it; prefer a header.
     */
    query: z
      .record(queryKeySchema, headerTemplateSchema)
      .refine((query) => Object.keys(query).length <= MAX_KEY_TEMPLATES, {
        message: "takes at most 20 query keys",
      })
      .default({}),
    /** Field name → the project secret it reads; every field must be used. */
    fields: z
      .record(fieldNameSchema, managedConnectionSecretRefSchema)
      .refine((fields) => Object.keys(fields).length <= MAX_KEY_TEMPLATES, {
        message: "takes at most 20 fields",
      })
      .default({}),
    /**
     * OAuth 2 settings, instead of a key. Sent with `headers`, `query` or
     * `fields` it is a 422 (`MANAGED_CONNECTION_AUTH_CONFLICT`).
     */
    oauth: httpConnectionOAuthSchema.optional(),
  })
  .strict()
  .superRefine((body, context) => {
    if (body.oauth !== undefined) {
      return;
    }
    if (Object.keys(body.fields).length === 0) {
      context.addIssue({
        code: "custom",
        message: "needs at least one field",
        path: ["fields"],
      });
    }
    if (
      Object.keys(body.headers).length + Object.keys(body.query).length ===
      0
    ) {
      context.addIssue({
        code: "custom",
        message: "needs at least one header or query key",
        path: ["headers"],
      });
    }
  });

export type SaveHttpConnectionInput = z.input<typeof saveHttpConnectionSchema>;
export type SaveHttpConnectionBody = z.output<typeof saveHttpConnectionSchema>;

/**
 * The saved HTTP connection, as every connection route shows it (with its
 * `http` definition), plus its key's shape and save advice.
 */
export const httpConnectionSchema = managedConnectionSchema.extend({
  method: z.string(),
  fields: z.record(z.string(), managedConnectionSecretRefSchema),
  headers: z.record(z.string(), z.string()),
  query: z.record(z.string(), z.string()),
  /** Advice that didn't block saving (long operation lists, short descriptions). */
  warnings: z.array(z.string()),
  /**
   * A catalog connector for the same service, when `baseUrl`'s host is one
   * of its API hosts. A suggestion only: saving isn't blocked.
   */
  suggestedConnector: z
    .object({ id: z.string(), label: z.string() })
    .nullable(),
});

export type HttpConnectionContract = z.infer<typeof httpConnectionSchema>;

/**
 * `POST /projects/:projectId/http-connections/:name/call`: one tool call
 * outside any run, to check an operation before a run uses it.
 */
export const callHttpConnectionToolSchema = z
  .object({
    /** The tool to call: an operation's name, or `http_request`. */
    tool: z.string().min(1).max(200),
    /** The tool's arguments. */
    input: anyJsonObjectSchema.default({}),
  })
  .strict();

export type CallHttpConnectionToolInput = z.input<
  typeof callHttpConnectionToolSchema
>;

/** The MCP tool result the relay would hand a run: API failures arrive with `isError`. */
export const httpConnectionToolResultSchema = z.object({
  isError: z.boolean(),
  content: z.array(anyJsonObjectSchema),
});

export type HttpConnectionToolResultContract = z.infer<
  typeof httpConnectionToolResultSchema
>;
