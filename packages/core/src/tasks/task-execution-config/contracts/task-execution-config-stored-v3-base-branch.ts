const BASE_BRANCH_TOKEN_PATTERN = /\{\{([^}]+)\}\}/g;

/**
 * Whether `template` passes the SDK's `repoBaseBranchSchema`
 * (`@scarn/sdk/repo-config`) as it stood when v3 rows were written. Frozen
 * here so converting a v3 row can't change when the write rule does: at most
 * 255 characters, a single line, only `{{input.…}}`, `{{env.NAME}}` and
 * `{{workItem.platformKey}}` tokens, and a valid branch name by
 * `git check-ref-format --branch` once each token stands for a plain segment.
 */
export const isV3BaseBranchTemplate = (template: string): boolean => {
  if (template.length > 255 || /[\r\n]/.test(template)) return false;
  for (const match of template.matchAll(BASE_BRANCH_TOKEN_PATTERN)) {
    const [root = "", ...rest] = (match[1] ?? "").split(".");
    const allowed =
      root === "input" ||
      (root === "env" && rest.length === 1 && rest[0] !== "") ||
      (root === "workItem" && rest.length === 1 && rest[0] === "platformKey");
    if (!allowed) return false;
  }
  const name = template.replace(BASE_BRANCH_TOKEN_PATTERN, "x");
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
};
