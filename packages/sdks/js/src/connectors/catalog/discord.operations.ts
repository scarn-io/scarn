/**
 * Discord's HTTP API v10, written by hand from its docs
 * (https://docs.discord.com/developers/reference). Discord publishes no
 * MCP server, so the relay serves these operations as MCP (ADR 0040).
 *
 * A thread is a channel in Discord's API: reading a thread or replying in
 * one uses the thread's ID wherever an operation takes a `channelId`.
 */
import type { JsonSchema } from "../../contracts/pipeline-document/json";
import type { HttpOperation } from "../http-operations";

const snowflake = (description: string): JsonSchema => ({
  type: "string",
  pattern: "^[0-9]{1,20}$",
  description,
});

const guildId = snowflake("The server's (guild's) ID.");
const channelId = snowflake("The channel's or thread's ID.");
const messageId = snowflake("The message's ID.");

const allowedMentions: JsonSchema = {
  type: "object",
  description:
    'Which mentions in `content` notify anyone. Without it every mention notifies; `{ "parse": [] }` notifies nobody, and listing "users", "roles" or "everyone" in `parse` allows those.',
  properties: {
    parse: {
      type: "array",
      items: { type: "string", enum: ["users", "roles", "everyone"] },
    },
    users: { type: "array", items: { type: "string" } },
    roles: { type: "array", items: { type: "string" } },
    replied_user: {
      type: "boolean",
      description: "Whether a reply notifies the author it replies to.",
    },
  },
  additionalProperties: false,
};

const autoArchiveDuration: JsonSchema = {
  type: "integer",
  enum: [60, 1440, 4320, 10080],
  description:
    "Minutes of inactivity after which the thread is archived: 60, 1440, 4320 or 10080.",
};

export const operations: readonly HttpOperation[] = [
  {
    name: "list_servers",
    description:
      "Lists the Discord servers (guilds) the bot is in, with each server's ID and name.",
    method: "GET",
    path: "/users/@me/guilds",
    params: {
      query: {
        before: snowflake("Only servers with an ID before this one."),
        after: snowflake("Only servers with an ID after this one."),
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 200,
          description: "How many servers to return (1-200, default 200).",
        },
      },
    },
  },
  {
    name: "list_channels",
    description:
      "Lists a server's channels and categories, with each channel's ID, name, type, topic and parent category. Threads aren't included; use list_active_threads.",
    method: "GET",
    path: "/guilds/{guildId}/channels",
    params: { path: { guildId } },
  },
  {
    name: "list_active_threads",
    description:
      "Lists the active (unarchived) threads in a server that the bot can see, with each thread's ID, name and parent channel.",
    method: "GET",
    path: "/guilds/{guildId}/threads/active",
    params: { path: { guildId } },
  },
  {
    name: "list_archived_threads",
    description:
      "Lists a channel's public archived threads, newest first. Page with `before`, an ISO 8601 timestamp from the last thread's `thread_metadata.archive_timestamp`.",
    method: "GET",
    path: "/channels/{channelId}/threads/archived/public",
    params: {
      path: { channelId },
      query: {
        before: {
          type: "string",
          format: "date-time",
          description: "Only threads archived before this ISO 8601 time.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "How many threads to return (1-100).",
        },
      },
    },
  },
  {
    name: "get_channel",
    description:
      "Gets one channel or thread: its name, type, topic, server and, for a thread, its parent channel and archive state.",
    method: "GET",
    path: "/channels/{channelId}",
    params: { path: { channelId } },
  },
  {
    name: "list_messages",
    description:
      "Lists a channel's or thread's messages, newest first: author, content, timestamp, attachments, embeds and the message each one replies to. Give at most one of `before`, `after` or `around` to page. Reading message content needs the bot's Message Content intent.",
    method: "GET",
    path: "/channels/{channelId}/messages",
    params: {
      path: { channelId },
      query: {
        before: snowflake("Only messages before this message ID."),
        after: snowflake("Only messages after this message ID."),
        around: snowflake("Messages around this message ID."),
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "How many messages to return (1-100, default 50).",
        },
      },
    },
  },
  {
    name: "get_message",
    description:
      "Gets one message in a channel or thread, with its author, content, attachments, embeds and reactions.",
    method: "GET",
    path: "/channels/{channelId}/messages/{messageId}",
    params: { path: { channelId, messageId } },
  },
  {
    name: "send_message",
    description:
      "Sends a message to a channel, or replies in a thread when `channelId` is the thread's ID. Set `message_reference` to reply to a specific message. Pass `allowed_mentions: { parse: [] }` unless the message should ping people.",
    method: "POST",
    path: "/channels/{channelId}/messages",
    params: { path: { channelId } },
    body: {
      contentType: "application/json",
      required: true,
      schema: {
        type: "object",
        properties: {
          content: {
            type: "string",
            minLength: 1,
            maxLength: 2000,
            description: "The message text, in Discord markdown.",
          },
          message_reference: {
            type: "object",
            description: "The message this one replies to.",
            properties: {
              message_id: messageId,
              fail_if_not_exists: {
                type: "boolean",
                description:
                  "Whether to fail when the replied-to message is gone (default true).",
              },
            },
            required: ["message_id"],
            additionalProperties: false,
          },
          allowed_mentions: allowedMentions,
        },
        required: ["content"],
        additionalProperties: false,
      },
    },
  },
  {
    name: "start_thread_from_message",
    description:
      "Starts a thread on an existing message in a text or announcement channel and returns the thread; reply in it with send_message and the thread's ID.",
    method: "POST",
    path: "/channels/{channelId}/messages/{messageId}/threads",
    params: { path: { channelId, messageId } },
    body: {
      contentType: "application/json",
      required: true,
      schema: {
        type: "object",
        properties: {
          name: {
            type: "string",
            minLength: 1,
            maxLength: 100,
            description: "The thread's name.",
          },
          auto_archive_duration: autoArchiveDuration,
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
];
