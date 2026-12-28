import { Http } from "../backend";
import { defineConnector } from "../define-connector";
import { discordTools } from "../tools/discord.tools";
import { operations } from "./discord.operations";

/**
 * Discord's HTTP API (https://docs.discord.com/developers/reference),
 * served as MCP by the relay: Discord has no MCP server of its own. It signs
 * in with a bot token, so the agent acts as the bot and sees only the
 * servers and channels the bot was added to. `DISCORD_BOT_TOKEN` is the
 * name Discord's own examples use. Discord asks every bot request for a
 * `DiscordBot (<url>, <version>)` user agent.
 */
export const discordConnector = defineConnector({
  id: "discord",
  label: "Discord",
  description:
    "Read Discord channels, threads and messages as a bot, and send messages and thread replies.",
  backend: Http.api({ baseUrl: "https://discord.com/api/v10", operations }),
  apiHosts: ["discord.com"],
  auth: {
    bot: {
      type: "apiKey",
      label: "Bot token",
      fields: {
        token: { label: "Bot token", env: "DISCORD_BOT_TOKEN" },
      },
      headers: {
        Authorization: "Bot {token}",
        "User-Agent": "DiscordBot (https://github.com/scarn-io/scarn, 1.0)",
      },
    },
  },
  tools: discordTools,
});
