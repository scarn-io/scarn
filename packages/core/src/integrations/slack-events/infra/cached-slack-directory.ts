import type { Logger } from "@scarn/observability/logging";
import type { SlackWebApi } from "@scarn/core/integrations/slack-api/application/slack-web-api";
import type { SlackBotTokenReader } from "@scarn/core/integrations/slack-installation/application/slack-bot-token-reader";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { SlackDirectory } from "../application/slack-directory";

export const SLACK_DIRECTORY_TTL_MS = 60 * 60 * 1000;

type Entry = { name: string | null; expiresAt: number };

/**
 * A {@link SlackDirectory} over the Web API (`users.info`,
 * `conversations.info`), caching each name in memory per installation for
 * an hour. Failed lookups aren't cached. Per process: each API instance
 * keeps its own cache, which only saves Slack calls.
 */
export class CachedSlackDirectory implements SlackDirectory {
  private readonly entries = new Map<string, Entry>();

  public constructor(
    private readonly deps: {
      slackWebApi: Pick<SlackWebApi, "userInfo" | "conversationInfo">;
      slackBotTokens: SlackBotTokenReader;
      timeProvider: TimeProvider;
      logger: Logger;
    },
  ) {}

  userDisplayName(
    installation: SlackInstallationEntity,
    userId: string,
  ): Promise<string | null> {
    return this.cached(installation, `user:${userId}`, async (token) => {
      const user = await this.deps.slackWebApi.userInfo(token, userId);
      return user.displayName ?? user.realName;
    });
  }

  channelName(
    installation: SlackInstallationEntity,
    channelId: string,
  ): Promise<string | null> {
    return this.cached(installation, `channel:${channelId}`, async (token) => {
      const channel = await this.deps.slackWebApi.conversationInfo(
        token,
        channelId,
      );
      return channel.name;
    });
  }

  clear(): void {
    this.entries.clear();
  }

  private async cached(
    installation: SlackInstallationEntity,
    key: string,
    load: (token: string) => Promise<string | null>,
  ): Promise<string | null> {
    const cacheKey = `${installation.id}:${key}`;
    const now = this.deps.timeProvider.now().getTime();
    const hit = this.entries.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      return hit.name;
    }
    try {
      const name = await load(this.deps.slackBotTokens.read(installation));
      this.entries.set(cacheKey, {
        name,
        expiresAt: now + SLACK_DIRECTORY_TTL_MS,
      });
      return name;
    } catch (error) {
      this.deps.logger.warn(
        { err: error, slackInstallationId: installation.id, lookup: key },
        "slack name lookup failed",
      );
      return null;
    }
  }
}
