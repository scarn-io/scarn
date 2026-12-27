import { z } from "zod";
import { managedConnectionSecretRefSchema } from "./managed-key-connection-contracts";
import { managedConnectionSchema } from "./managed-connection-contracts";

/**
 * Custom key connections (decision 8): `PUT
 * /projects/:projectId/key-connections/:name`. A URL that isn't a catalog
 * connector's, header templates whose `{field}` placeholders each name one
 * of the connection's fields, and fields that point at project secrets by
 * name. No options: the URL is typed in full. The body never holds a value.
 */

/** An HTTP header name (RFC 9110 token). */
export const headerNameSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u, "must be an HTTP header name");

/** A header value with `{field}` placeholders; no line breaks or control characters. */
export const headerTemplateSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (value) => !/\p{Cc}/u.test(value.replaceAll("\t", "")),
    "must not hold control characters",
  );

/** A field name a template's `{field}` placeholder can name. */
export const fieldNameSchema = z
  .string()
  .min(1)
  .max(63)
  .regex(
    /^[A-Za-z][A-Za-z0-9_]*$/u,
    "must start with a letter and hold only letters, digits and underscores",
  );

export const saveCustomKeyConnectionSchema = z
  .object({
    /** Shown in the web app; defaults to the name. */
    label: z.string().trim().min(1).max(200).optional(),
    /** The MCP server's full URL: https, no query, fragment or credentials. */
    url: z.string().min(1).max(2048),
    /** Header name → template (e.g. `{ Authorization: "Bearer {token}" }`). */
    headers: z
      .record(headerNameSchema, headerTemplateSchema)
      .refine((headers) => Object.keys(headers).length > 0, {
        message: "needs at least one header",
      })
      .refine((headers) => Object.keys(headers).length <= 20, {
        message: "takes at most 20 headers",
      }),
    /** Field name → the project secret it reads; every field must be used. */
    fields: z
      .record(fieldNameSchema, managedConnectionSecretRefSchema)
      .refine((fields) => Object.keys(fields).length > 0, {
        message: "needs at least one field",
      })
      .refine((fields) => Object.keys(fields).length <= 20, {
        message: "takes at most 20 fields",
      }),
  })
  .strict();

export type SaveCustomKeyConnectionInput = z.infer<
  typeof saveCustomKeyConnectionSchema
>;

/** The saved custom key connection, as every connection route shows it, plus its key's shape. */
export const customKeyConnectionSchema = managedConnectionSchema.extend({
  method: z.string(),
  fields: z.record(z.string(), managedConnectionSecretRefSchema),
  headers: z.record(z.string(), z.string()),
});

export type CustomKeyConnectionContract = z.infer<
  typeof customKeyConnectionSchema
>;
