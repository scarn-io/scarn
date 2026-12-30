import { describe, expect } from "bun:test";
import { renderCustomSetup } from "@scarn/shared-core/render";
import { resolveRepoConfig, type RepoConfig } from "@scarn/shared-core/steps";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { stepDefinitionToUpsertBody } from "@/pipeline-definitions/setup/application/setup-render-input";
import { stepDefinitionEntityToContract } from "@/pipeline-definitions/step-definition/application/step-definition-contract-mapper";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import { concurrentTest } from "tests/utils";

const SHA = "0123456789abcdef0123456789abcdef01234567";

const upsertBodyOf = (repo: RepoConfig) =>
  stepDefinitionToUpsertBody({
    ...stepDefinitionEntityToContract(
      StepDefinitionEntity.create({
        projectId: createUuidV7(),
        key: "ci-test",
        name: "Test",
        prompt: "Run the tests.",
        version: 1,
        kind: "user_defined",
        inputSchemaJson: {
          type: "object",
          properties: { sha: { type: "string" } },
          required: ["sha"],
        },
        resultSchemaJson: { type: "object" },
        taskExecutionConfigId: createUuidV7(),
        status: "active",
      }),
      null,
    ),
    repo,
  });

const codeOf = (repo: RepoConfig) =>
  renderCustomSetup({
    baseKey: "ci",
    steps: [upsertBodyOf(repo)],
    pipeline: null,
    automation: null,
  })
    .files.map((file) => file.contents)
    .join("\n");

describe("a stored commit repo as setup code", () => {
  for (const sha of [SHA, "{{input.sha}}"]) {
    concurrentTest(`${sha}: default gitCredentials are left out`, () => {
      const repo = resolveRepoConfig({ mode: "commit", sha });
      expect(repo).toMatchObject({ gitCredentials: "auto" });
      expect(upsertBodyOf(repo).repo).toEqual({ mode: "commit", sha });
      expect(codeOf(repo)).toContain(`Repo.commit("${sha}")`);
    });

    concurrentTest(`${sha}: gitCredentials none is kept`, () => {
      const repo = resolveRepoConfig({
        mode: "commit",
        sha,
        gitCredentials: "none",
      });
      expect(upsertBodyOf(repo).repo).toEqual({
        mode: "commit",
        sha,
        gitCredentials: "none",
      });
      expect(codeOf(repo).replace(/\s+/gu, " ")).toContain(
        `Repo.commit("${sha}", { "gitCredentials": "none" })`,
      );
    });
  }
});
