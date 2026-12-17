import { z } from "zod";

const GITHUB_PATH = /^\/?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/u;

/**
 * A run's request for a git credential: what git's credential helper sees
 * (`host`, `path`) and whether it will read or push.
 */
export const issueTaskRunGitCredentialInputSchema = z.object({
  claimToken: z.string().trim().min(1),
  host: z.string().trim().min(1),
  path: z.string().trim().min(1),
  access: z.enum(["read", "write"]),
});

export type IssueTaskRunGitCredentialInput = z.input<
  typeof issueTaskRunGitCredentialInputSchema
>;

export const taskRunGitCredentialSchema = z.object({
  username: z.literal("x-access-token"),
  password: z.string().min(1),
  expiresAt: z.string(),
});

export type TaskRunGitCredentialContract = z.infer<
  typeof taskRunGitCredentialSchema
>;

/**
 * `{ owner, name }` for a `github.com` `owner/name[.git]` path, or null for
 * any other host or path shape.
 */
export const parseGitHubCredentialTarget = (input: {
  host: string;
  path: string;
}): { owner: string; name: string } | null => {
  if (input.host.toLowerCase() !== "github.com") return null;
  const match = GITHUB_PATH.exec(input.path);
  const owner = match?.[1];
  const name = match?.[2];
  if (!owner || !name) return null;
  if ([owner, name].some((part) => part === "." || part === "..")) return null;
  return { owner, name };
};
