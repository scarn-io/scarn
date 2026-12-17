import { describe, expect, test } from "bun:test";
import { parseGitHubCredentialTarget } from "@/tasks/task-run/contracts/task-run-git-credential-contracts";

describe("parseGitHubCredentialTarget", () => {
  test("accepts owner/name with or without .git and a leading slash", () => {
    for (const path of [
      "acme/app",
      "acme/app.git",
      "/acme/app.git",
      "acme/app/",
    ]) {
      expect(parseGitHubCredentialTarget({ host: "github.com", path })).toEqual(
        {
          owner: "acme",
          name: "app",
        },
      );
    }
    expect(
      parseGitHubCredentialTarget({ host: "GitHub.com", path: "acme/my.repo" }),
    ).toEqual({ owner: "acme", name: "my.repo" });
  });

  test("refuses other hosts and other path shapes", () => {
    expect(
      parseGitHubCredentialTarget({ host: "gitlab.com", path: "acme/app" }),
    ).toBeNull();
    for (const path of ["acme", "acme/app/extra", "../app", "acme/app?x=1"]) {
      expect(
        parseGitHubCredentialTarget({ host: "github.com", path }),
      ).toBeNull();
    }
  });
});
