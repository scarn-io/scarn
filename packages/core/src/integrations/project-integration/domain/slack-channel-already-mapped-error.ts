import { CoreError } from "@scarn/core/lib/errors";

/** The project a chosen channel already serves, named only to its members. */
export type SlackChannelMappedTo = {
  channelId: string;
  /** Null unless the viewer is a member of that project. */
  project: { id: string; name: string } | null;
};

/**
 * Choosing a channel another project already serves (decision 9 of
 * `docs/plans/slack-integration.md`; 409). `meta.project` names it only
 * when the viewer is a member of it.
 */
export class SlackChannelAlreadyMappedError extends CoreError {
  constructor(mappedTo?: SlackChannelMappedTo) {
    const where = mappedTo?.project
      ? ` (${mappedTo.project.name})`
      : " to another project";
    super({
      code: "SLACK_CHANNEL_ALREADY_MAPPED",
      message: mappedTo
        ? `Slack channel ${mappedTo.channelId} is already connected${where}.`
        : "A chosen Slack channel is already connected to another project.",
      status: 409,
      meta: mappedTo
        ? { channelId: mappedTo.channelId, project: mappedTo.project }
        : undefined,
    });
  }
}
