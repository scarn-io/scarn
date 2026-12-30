import { z } from "zod";

/**
 * Wire schema for a step's repository access (`repo`): what the worker does
 * with the clone.
 *
 * - `readOnly`: clones and checks out the base branch, but creates no work
 *   branch, commits nothing and pushes nothing.
 * - `readWrite`: creates a work branch, commits and pushes. `message` is the
 *   commit message template (`{{input.…}}` and `{{result.…}}` tokens only)
 *   and `onPushFailure` picks whether a failed push fails the step.
 * - `commit`: checks out exactly the commit `sha`, detached, with no branch;
 *   commits nothing and pushes nothing. `sha` is a template like `baseBranch`
 *   that must render to a full commit SHA (`isFullCommitSha`).
 *
 * Every mode carries `gitCredentials` (`"auto"` or `"none"`): whether git
 * inside the container gets credentials through the worker's credential relay
 * when the worker offers one. `readOnly` and `readWrite` also carry
 * `baseBranch`, a branch
 * template (`{{input.…}}` and `{{env.NAME}}` tokens only) the worker renders,
 * which beats the previous step's work branch when set. `readWrite` also
 * carries `workBranch`: a new branch, or the branch the step started from.
 *
 * Two shapes of the same data. `RepoConfigInput` is what an author or API client
 * sends and may leave things out; `RepoConfig` is what is stored, returned and
 * handed to the worker, fully resolved by `resolveRepoConfig`. A resolved
 * `RepoConfig` is also a valid `RepoConfigInput`, so a client can send back what
 * it read (hence a `null` message is accepted on input), except one stored
 * with a `{{workItem.…}}` token: those are still read but no longer written.
 *
 * Every runtime accepts every repository mode.
 */

export const MAX_REPO_COMMIT_MESSAGE_LENGTH = 500;

export const REPO_COMMIT_MESSAGE_TOKEN_ROOTS: readonly string[] = [
  "input",
  "result",
];

export type RepoMode = "readOnly" | "readWrite" | "commit";
export type RepoOnPushFailure = "fail" | "warn";

const TOKEN_PATTERN = /\{\{([^}]+)\}\}/g;

/**
 * Which `{{…}}` tokens a repo template may use. A root in `roots` passes
 * with any path, except that a root in `singleSegmentRoots` takes exactly one
 * path segment. A path in `legacyPaths` also passes: what stored configs
 * written before work item tokens were removed may still hold.
 */
type TemplateTokenRules = {
  readonly roots: readonly string[];
  readonly singleSegmentRoots?: readonly string[];
  readonly legacyPaths?: readonly string[];
};

/**
 * Every `{{…}}` token in `template` that `rules` disallow, in order of
 * appearance: its root when that is not one of `rules.roots`, else the whole
 * path. A `workItem` token is always listed by its whole path. Tokens are
 * parsed the way `renderPromptTemplate` renders them.
 */
function findDisallowedTemplateTokens(
  template: string,
  rules: TemplateTokenRules,
): string[] {
  const disallowed: string[] = [];
  for (const match of template.matchAll(TOKEN_PATTERN)) {
    const path = match[1] ?? "";
    const [root = "", ...rest] = path.split(".");
    if (rules.legacyPaths?.includes(path)) continue;
    if (root === "workItem") {
      disallowed.push(path);
    } else if (!rules.roots.includes(root)) {
      disallowed.push(root);
    } else if (
      rules.singleSegmentRoots?.includes(root) &&
      (rest.length !== 1 || rest[0] === "")
    ) {
      disallowed.push(path);
    }
  }
  return disallowed;
}

/**
 * Checks `template`'s tokens against `rules`: one issue per `{{workItem.…}}`
 * token, telling the author to bind it into the step's input, and one issue
 * listing the allowed tokens (`allowed`) when any other token is disallowed.
 */
function checkTemplateTokens(rules: TemplateTokenRules, allowed: string) {
  return (template: string, ctx: z.RefinementCtx): void => {
    const disallowed = findDisallowedTemplateTokens(template, rules);
    const workItemTokens = disallowed.filter(
      (token) => token.split(".")[0] === "workItem",
    );
    for (const token of workItemTokens) {
      ctx.addIssue({
        code: "custom",
        message: `{{${token}}} is no longer supported: bind it into the step's input and use {{input.…}}`,
      });
    }
    if (disallowed.length > workItemTokens.length) {
      ctx.addIssue({
        code: "custom",
        message: `may only use ${allowed} tokens`,
      });
    }
  };
}

const COMMIT_MESSAGE_TOKEN_RULES: TemplateTokenRules = {
  roots: REPO_COMMIT_MESSAGE_TOKEN_ROOTS,
};

/**
 * The `{{workItem.…}}` tokens a commit message could use before they were
 * removed. Accepted only when reading a stored or returned `RepoConfig`.
 */
const LEGACY_COMMIT_MESSAGE_WORK_ITEM_PATHS: readonly string[] = [
  "workItem.title",
  "workItem.platformKey",
];

/**
 * Every `{{…}}` token in `message` a commit message may not use, in order of
 * appearance: its root when that is not one of
 * `REPO_COMMIT_MESSAGE_TOKEN_ROOTS`, or the whole path for a `{{workItem.…}}`
 * token (no longer supported).
 */
export function findDisallowedCommitMessageTokenRoots(
  message: string,
): string[] {
  return findDisallowedTemplateTokens(message, COMMIT_MESSAGE_TOKEN_RULES);
}

export const MAX_REPO_BASE_BRANCH_LENGTH = 255;

/**
 * The token roots a `baseBranch` template may use. No `result`: there is no
 * result before the step runs. `{{env.X}}` names one variable of the step's
 * environment.
 */
export const REPO_BASE_BRANCH_TOKEN_ROOTS: readonly string[] = ["input", "env"];

const BASE_BRANCH_TOKEN_RULES: TemplateTokenRules = {
  roots: REPO_BASE_BRANCH_TOKEN_ROOTS,
  singleSegmentRoots: ["env"],
};

/** The `{{workItem.…}}` token a `baseBranch` could use before it was removed. */
const LEGACY_BASE_BRANCH_WORK_ITEM_PATHS: readonly string[] = [
  "workItem.platformKey",
];

/**
 * Every `{{…}}` token in `baseBranch` a base branch template may not use, as
 * `findDisallowedCommitMessageTokenRoots` reports them. An `env` token must
 * name exactly one variable.
 */
export function findDisallowedBaseBranchTokens(baseBranch: string): string[] {
  return findDisallowedTemplateTokens(baseBranch, BASE_BRANCH_TOKEN_RULES);
}

/**
 * Whether `name` is a valid branch name by `git check-ref-format --branch`'s
 * rules.
 */
export function isValidGitBranchName(name: string): boolean {
  if (name === "" || name === "@") return false;
  if (name.startsWith("-") || name.startsWith("/")) return false;
  if (name.endsWith("/") || name.endsWith(".")) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{")) {
    return false;
  }
  // eslint-disable-next-line no-control-regex -- git rejects ASCII control characters
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false;
  return name
    .split("/")
    .every(
      (component) => !component.startsWith(".") && !component.endsWith(".lock"),
    );
}

/**
 * Whether `template`'s literal text can be part of a valid branch name: each
 * token is stood in for by a plain segment, so a token-free template must be
 * a valid branch name itself. The rendered name is checked again by the
 * worker.
 */
export function isValidBaseBranchTemplate(template: string): boolean {
  return isValidGitBranchName(template.replace(TOKEN_PATTERN, "x"));
}

const BASE_BRANCH_ALLOWED_TOKENS = "{{input.…}} and {{env.NAME}}";

const baseBranchSchema = (rules: TemplateTokenRules) =>
  z
    .string()
    .max(MAX_REPO_BASE_BRANCH_LENGTH)
    .refine((baseBranch) => !/[\r\n]/.test(baseBranch), {
      message: "must be a single line",
    })
    .superRefine(checkTemplateTokens(rules, BASE_BRANCH_ALLOWED_TOKENS))
    .refine(isValidBaseBranchTemplate, {
      message: "must be a valid branch name (git check-ref-format --branch)",
    });

export const repoBaseBranchSchema = baseBranchSchema(BASE_BRANCH_TOKEN_RULES);

/** `repoBaseBranchSchema`, also accepting the legacy `{{workItem.platformKey}}`. */
const storedRepoBaseBranchSchema = baseBranchSchema({
  ...BASE_BRANCH_TOKEN_RULES,
  legacyPaths: LEGACY_BASE_BRANCH_WORK_ITEM_PATHS,
});

export const MAX_REPO_COMMIT_SHA_LENGTH = 255;

/**
 * Whether `sha` is a full commit SHA as git prints it: 40 lowercase hex
 * characters, or 64 in a SHA-256 repository.
 */
export function isFullCommitSha(sha: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha);
}

/**
 * Whether `template` can render to a full commit SHA: a token-free one must be
 * a full SHA itself, and the literal text around tokens must be lowercase hex.
 * The rendered value is checked again by the worker.
 */
export function isValidCommitShaTemplate(template: string): boolean {
  const literal = template.replace(TOKEN_PATTERN, "");
  return literal === template
    ? isFullCommitSha(template)
    : /^[0-9a-f]{0,64}$/.test(literal);
}

/** A `commit` repo's `sha`; it takes the same tokens as `baseBranch`. */
export const repoCommitShaSchema = z
  .string()
  .max(MAX_REPO_COMMIT_SHA_LENGTH)
  .refine((sha) => !/[\r\n]/.test(sha), { message: "must be a single line" })
  .superRefine(
    checkTemplateTokens(BASE_BRANCH_TOKEN_RULES, BASE_BRANCH_ALLOWED_TOKENS),
  )
  .refine(isValidCommitShaTemplate, {
    message:
      "must be a full commit SHA (40 or 64 lowercase hex characters) or a template that renders to one",
  });

/**
 * Which branch a `readWrite` step commits to. `create`: a new
 * `scarn/<key>-<id>` branch. `base`: the branch the step started from.
 */
export const repoWorkBranchSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("create") }).strict(),
    z.object({ kind: z.literal("base") }).strict(),
  ])
  .meta({
    id: "RepoWorkBranch",
    description:
      "Which branch a `readWrite` step commits to: `create` a new `scarn/<key>-<id>` branch, or `base`, the branch the step started from.",
  });
export type RepoWorkBranch = z.output<typeof repoWorkBranchSchema>;

const commitMessageSchema = (rules: TemplateTokenRules) =>
  z
    .string()
    .max(MAX_REPO_COMMIT_MESSAGE_LENGTH)
    .refine((message) => !/[\r\n]/.test(message), {
      message: "must be a single line",
    })
    .superRefine(checkTemplateTokens(rules, "{{input.…}} and {{result.…}}"));

export const repoCommitMessageSchema = commitMessageSchema(
  COMMIT_MESSAGE_TOKEN_RULES,
);

/**
 * `repoCommitMessageSchema`, also accepting the legacy `{{workItem.title}}`
 * and `{{workItem.platformKey}}`.
 */
const storedRepoCommitMessageSchema = commitMessageSchema({
  ...COMMIT_MESSAGE_TOKEN_RULES,
  legacyPaths: LEGACY_COMMIT_MESSAGE_WORK_ITEM_PATHS,
});

const onPushFailureSchema = z.enum(["fail", "warn"]);

/**
 * Whether git inside the step's container gets credentials through the
 * worker's per-run credential relay.
 *
 * - `auto` (the default): yes, when the worker has git credentials enabled.
 *   The credential is whatever the worker's source issues; with the worker
 *   host's own git it may be able to push, so this names no permission.
 * - `none`: the container gets no git credentials from Scarn.
 */
export const repoGitCredentialsSchema = z.enum(["auto", "none"]).meta({
  id: "RepoGitCredentials",
  description:
    "Whether git inside the step's container gets credentials through the worker's credential relay: `auto` (the default) or `none`.",
});
export type RepoGitCredentials = z.output<typeof repoGitCredentialsSchema>;

export const repoConfigInputSchema = z
  .discriminatedUnion("mode", [
    z
      .object({
        mode: z.literal("readOnly"),
        gitCredentials: repoGitCredentialsSchema.optional(),
        baseBranch: repoBaseBranchSchema.nullish(),
      })
      .strict(),
    z
      .object({
        mode: z.literal("readWrite"),
        message: repoCommitMessageSchema.nullish(),
        onPushFailure: onPushFailureSchema.optional(),
        gitCredentials: repoGitCredentialsSchema.optional(),
        baseBranch: repoBaseBranchSchema.nullish(),
        workBranch: repoWorkBranchSchema.optional(),
      })
      .strict(),
    z
      .object({
        mode: z.literal("commit"),
        sha: repoCommitShaSchema,
        gitCredentials: repoGitCredentialsSchema.optional(),
      })
      .strict(),
  ])
  .meta({
    id: "RepoConfigInput",
    description:
      "A step's repository access as sent: `readOnly` clones and checks out the base branch; `readWrite` also creates a work branch, commits and pushes; `commit` checks out exactly the commit `sha`, detached, and pushes nothing. Omitted fields take their defaults.",
  });

/**
 * The resolved shape, as stored, returned and handed to the worker. Unlike
 * `repoConfigInputSchema` it still accepts the `{{workItem.…}}` tokens configs
 * stored before their removal may hold, so reading those keeps working.
 */
export const repoConfigSchema = z
  .discriminatedUnion("mode", [
    z
      .object({
        mode: z.literal("readOnly"),
        gitCredentials: repoGitCredentialsSchema,
        baseBranch: storedRepoBaseBranchSchema.nullable(),
      })
      .strict(),
    z
      .object({
        mode: z.literal("readWrite"),
        message: storedRepoCommitMessageSchema.nullable(),
        onPushFailure: onPushFailureSchema,
        gitCredentials: repoGitCredentialsSchema,
        baseBranch: storedRepoBaseBranchSchema.nullable(),
        workBranch: repoWorkBranchSchema,
      })
      .strict(),
    z
      .object({
        mode: z.literal("commit"),
        sha: repoCommitShaSchema,
        gitCredentials: repoGitCredentialsSchema,
      })
      .strict(),
  ])
  .meta({
    id: "RepoConfig",
    description:
      "A step's resolved repository access, as stored, returned and handed to the worker.",
  });

export type RepoConfigInput = z.input<typeof repoConfigInputSchema>;
export type RepoConfig = z.output<typeof repoConfigSchema>;

/** The template that decides what a step checks out, and the field it is in. */
export type RepoCheckoutTemplate = {
  field: "baseBranch" | "sha";
  template: string;
};

/** `repo`'s `sha` or `baseBranch`; null when it sets neither. */
export function repoCheckoutTemplate(
  repo: RepoConfigInput | null | undefined,
): RepoCheckoutTemplate | null {
  if (repo == null) return null;
  if (repo.mode === "commit") return { field: "sha", template: repo.sha };
  return repo.baseBranch == null
    ? null
    : { field: "baseBranch", template: repo.baseBranch };
}

/**
 * Fills what an author left out: an omitted `repo` becomes the runtime's default
 * (`readWrite` for every runtime), an omitted
 * `onPushFailure` becomes `"fail"`, an omitted `message` becomes `null` and an
 * omitted `gitCredentials` becomes `"auto"`, an omitted `baseBranch` becomes
 * `null` and an omitted `workBranch` becomes `{ kind: "create" }`. A `commit`
 * repo has only `gitCredentials` to fill.
 */
export function resolveRepoConfig(input?: RepoConfigInput | null): RepoConfig {
  const mode = input?.mode ?? "readWrite";
  const gitCredentials = input?.gitCredentials ?? "auto";
  if (input?.mode === "commit") {
    return { mode: input.mode, sha: input.sha, gitCredentials };
  }

  const baseBranch = input?.baseBranch ?? null;
  if (mode === "readOnly") {
    return { mode, gitCredentials, baseBranch };
  }

  const readWrite = input?.mode === "readWrite" ? input : undefined;
  return {
    mode: "readWrite",
    message: readWrite?.message ?? null,
    onPushFailure: readWrite?.onPushFailure ?? "fail",
    gitCredentials,
    baseBranch,
    workBranch: readWrite?.workBranch ?? { kind: "create" },
  };
}
