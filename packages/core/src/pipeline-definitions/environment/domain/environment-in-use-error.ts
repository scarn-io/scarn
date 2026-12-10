import { CoreError } from "@scarn/core/lib/errors";

export type EnvironmentReferences = {
  stepKeys: readonly string[];
  /** Chat config sources naming it: `project` for the project's chat defaults, `integration:<id>` for a Slack integration. */
  chatConfigs: readonly string[];
};

const chatConfigLabel = (source: string): string =>
  source === "project"
    ? "the project's chat defaults"
    : source.startsWith("integration:")
      ? `Slack integration ${source.slice("integration:".length)}`
      : `chat config ${source}`;

/**
 * Deleting an environment that an active step definition or chat config
 * still names (409).
 */
export class EnvironmentInUseError extends CoreError {
  constructor(name: string, references: EnvironmentReferences) {
    const users = [
      ...(references.stepKeys.length > 0
        ? [`step definitions: ${references.stepKeys.join(", ")}`]
        : []),
      ...references.chatConfigs.map(chatConfigLabel),
    ];
    super({
      code: "ENVIRONMENT_IN_USE",
      message: `Environment "${name}" is used by ${users.join("; ")}. Change those to another environment first.`,
      status: 409,
      meta: {
        name,
        stepKeys: [...references.stepKeys],
        chatConfigs: [...references.chatConfigs],
      },
    });
  }
}
