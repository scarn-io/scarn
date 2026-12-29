/**
 * The grants an agent asks for before it hands over (`.scarn/grant-request.json`).
 * The opencode plugin's `scarn-request-access` tool writes it; the worker
 * reads it, sends it as the yield's `grantRequest` and deletes it.
 * `grantSchema` mirrors the server's write rules for one work item grant; a
 * request may also name the repo grant (`write` on `repo`) or a files grant.
 */
import type { FilesGrant, Grant } from "@scarn/sdk/steps";
import { isProjectFolderPath } from "@scarn/sdk/steps/files-limits";
import { z } from "zod";

export const GRANT_REQUEST_RELATIVE_PATH = ".scarn/grant-request.json";

const labelsSchema = z
  .array(z.string().trim().min(1).max(200))
  .min(1)
  .max(50)
  .refine((labels) => new Set(labels).size === labels.length, {
    message: "Grant labels must be unique",
  });

const resource = z.literal("workItem");
const changeScope = z.enum(["self", "children"]);
const keyPrefix = z.string().min(1).max(200).optional();

/** One work item grant, as the server accepts it. */
export const grantSchema = z.discriminatedUnion("action", [
  z.object({
    resource,
    action: z.literal("read"),
    scope: z.enum(["self", "children", "project"]),
  }),
  z.discriminatedUnion("scope", [
    z.object({ resource, action: z.literal("update"), scope: changeScope }),
    z.object({
      resource,
      action: z.literal("update"),
      scope: z.literal("project"),
      keyPrefix,
      labels: labelsSchema.optional(),
    }),
  ]),
  z.object({ resource, action: z.literal("comment"), scope: changeScope }),
  z.object({
    resource,
    action: z.literal("label"),
    scope: changeScope,
    labels: labelsSchema,
  }),
  z.object({ resource, action: z.literal("block"), scope: changeScope }),
  z.object({ resource, action: z.literal("close"), scope: changeScope }),
  z.discriminatedUnion("scope", [
    z.object({
      resource,
      action: z.literal("create"),
      scope: z.literal("children"),
      labels: labelsSchema,
    }),
    z.object({
      resource,
      action: z.literal("create"),
      scope: z.literal("project"),
      labels: labelsSchema,
      keyPrefix,
    }),
  ]),
]) satisfies z.ZodType<Grant>;

/** The repo grant: the Task's runs may push to the project's repo. */
export type RepoWriteGrant = {
  resource: "repo";
  action: "write";
  scope: "self";
};

export const REPO_WRITE_GRANT: RepoWriteGrant = {
  resource: "repo",
  action: "write",
  scope: "self",
};

export const repoWriteGrantSchema = z.object({
  resource: z.literal("repo"),
  action: z.literal("write"),
  scope: z.literal("self"),
}) satisfies z.ZodType<RepoWriteGrant>;

const filesResource = z.literal("files");

const filesPath = z.string().refine(isProjectFolderPath, {
  message:
    "A files grant's path must be '/' or a folder path such as /reports, outside /runs",
});

/** One files grant, as the server accepts it. */
export const filesGrantSchema = z.discriminatedUnion("action", [
  z.object({
    resource: filesResource,
    action: z.literal("read"),
    path: filesPath,
  }),
  z.object({
    resource: filesResource,
    action: z.literal("write"),
    path: filesPath,
    overwrite: z.boolean().optional(),
  }),
  z.object({
    resource: filesResource,
    action: z.literal("delete"),
    path: filesPath,
  }),
]) satisfies z.ZodType<FilesGrant>;

/** A grant an agent may ask for: a work item grant, a files grant or the repo grant. */
export type RequestedGrant = Grant | RepoWriteGrant;

export const requestedGrantSchema = z.union([
  grantSchema,
  filesGrantSchema,
  repoWriteGrantSchema,
]) satisfies z.ZodType<RequestedGrant>;

/** Whether `grant` is the repo grant. */
export const isRepoWriteGrant = (
  grant: RequestedGrant,
): grant is RepoWriteGrant => grant.resource === "repo";

/** What the yield's `grantRequest` carries. */
export const grantRequestSchema = z.object({
  reason: z.string().trim().min(1).max(2000),
  grants: z.array(requestedGrantSchema).min(1).max(20),
});

export type GrantRequest = { reason: string; grants: RequestedGrant[] };
