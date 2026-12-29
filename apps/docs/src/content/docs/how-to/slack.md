---
title: Ask @scarn in Slack
description: Add Scarn's bot to Slack channels so anyone there can run a pipeline with @scarn, which acks and replies through Slack steps
---

Add **@scarn** to your Slack channels, and anyone there can write
`@scarn <request>` to run a pipeline of yours. A
[project automation](/scarn/guides/automations/#slack-mentions) with an
`integrations.slack.mention` rule says which pipeline, and the pipeline acks
and replies through its own Slack steps: Scarn posts nothing on its behalf.

## Add @scarn

Open **Project settings → Integrations → Add to Slack** and approve the app
(admins, by default). The card then walks you through:

1. **Link the workspace**: Scarn is installed in the workspace and linked to
   the project. Other projects can link the same workspace.
2. **Invite @scarn**: run `/invite @scarn` in each channel it should hear.
   The bot only hears channels it's in.
3. **Handle mentions**: publish and enable an automation with an
   `integrations.slack.mention` rule that filters channels in `when`.
4. **Try it**: post `@scarn what does this repo do?` in one of those
   channels.

To ack and reply, the project also needs a
[Slack connection](/scarn/connections/slack/), which the pipeline's Slack steps
post through.

## Ack and reply

The steps are code steps that call Slack's MCP server through the connection:

```typescript
import { slack } from "@scarn/sdk/connectors";
import { defineCodeStep, Runtime, z } from "@scarn/sdk/steps";

const connectors = { slack };
const environment = { runtime: Runtime.managed.bun1() };

export const ack = defineCodeStep({
  key: "slack-ack",
  name: "Ack the mention",
  environment,
  connectors,
  inputSchema: z.object({ channelId: z.string(), ts: z.string() }),
  resultSchema: z.object({}),
  fn: async ({ channelId, ts }, { connectors }) => {
    await connectors.slack.call("slack_add_reaction", {
      channel_id: channelId,
      message_ts: ts,
      emoji: "eyes",
    });
    return {};
  },
});

export const post = defineCodeStep({
  key: "slack-post",
  name: "Post in the thread",
  environment,
  connectors,
  inputSchema: z.object({
    channelId: z.string(),
    threadTs: z.string(),
    text: z.string(),
  }),
  resultSchema: z.object({}),
  fn: async ({ channelId, threadTs, text }, { connectors }) => {
    await connectors.slack.call("slack_send_message", {
      channel_id: channelId,
      thread_ts: threadTs,
      message: text,
    });
    return {};
  },
});
```

Slack's tool catalog isn't typed in the SDK, so `call` takes the tool's name
and arguments as Slack's server lists them. Keep posting in its own small
step: a retried step may post twice, but redoes nothing else. Posts show as
the connection's Slack user, not as @scarn.

The pipeline acks, answers, then posts the answer in the thread:

```typescript
const posted = succeed("posted");

export default definePipeline({
  key: "slack-request",
  input: z.object({
    request: z.string(),
    channelId: z.string(),
    ts: z.string(),
    threadTs: z.string(),
  }),
  start: (run) => ack({ channelId: run.input.channelId, ts: run.input.ts }),
  flow: (run) => [
    ack.next(() => answer({ request: run.input.request })),
    answer.next((r) =>
      post({
        channelId: run.input.channelId,
        threadTs: run.input.threadTs,
        text: r.result.summary,
      }),
    ),
    post.next(posted),
  ],
});
```

`answer` is an agent step of yours. A run that fails before `post` says
nothing in Slack; add a route that posts on failure if you want one.

## Write the rule

```typescript
const thread = (r: EventContext<"integrations.slack.mention">) =>
  concat("slack:", r.event.slack.channelId, ":", r.event.slack.threadTs);

export default defineAutomation({
  key: "slack",
  scope: "project",
  rules: [
    onEvent({
      key: "answer-mentions",
      event: "integrations.slack.mention",
      conversation: thread,
      concurrency: { max: 1, waiting: 10, key: thread },
      routes: [
        {
          when: (r) => equal(r.event.slack.channelId, "C0123456789"),
          to: (r) =>
            slackRequest({
              request: r.event.slack.text,
              channelId: r.event.slack.channelId,
              ts: r.event.slack.ts,
              threadTs: r.event.slack.threadTs,
            }),
        },
      ],
    }),
  ],
});
```

- **`when`** picks channels by ID. Copy a channel's ID from its details in
  Slack.
- **`conversation`** keys the steps' sessions by thread, so a later mention in
  the thread carries on from earlier turns.
- **`concurrency.key`** runs one mention per thread at a time, with up to 10
  more held behind it in order.

Push both, then turn the automation on with `scarn automations enable slack`.
Every matching rule in every enabled automation fires, in every project linked
to the workspace. A mention that starts nothing, or is held or skipped, shows
in **Project → Settings → Deliveries**. See
[Slack mentions](/scarn/guides/automations/#slack-mentions) for what `r.event`
holds.

## Who can use it

- **Publishing an automation decides who can start runs.** Anyone in a
  channel the rule answers in can start one, guests included, without a Scarn
  account.
- **A rule without a channel filter answers in every channel the bot is in**,
  including channels other projects linked to the workspace use. Publishing
  warns with `AUTOMATION_SLACK_RULE_NO_CHANNEL_FILTER`.
- **The pipeline's steps decide what a run can do.** Each step's
  [repo access](/scarn/reference/sdk/#repo) and `project` grants apply; a run
  from Slack has no work item, so `self` and `children` grants don't. A step
  with `Repo.readWrite()` can push branches for anyone in the channel.
- **The thread sees what the pipeline posts.** Treat the mention's text as
  untrusted; a screening step before the answering one is the place to refuse
  requests.

:::caution
Anyone in the channels your rules answer in can start the pipeline. Filter
channels in `when`, keep steps read-only unless you mean them to push, and
protect your base branch.
:::

## Remove it

Removing the integration stops @scarn answering for the project. For the
workspace's last project, Scarn also removes the app from Slack and says
whether Slack confirmed it. If someone removes the app in Slack, the card shows
an error until you **Add to Slack** again.

## On your own server

Create a Slack app from this manifest, with your server's URL:

```yaml
display_information:
  name: Scarn
features:
  bot_user:
    display_name: scarn
    always_online: true
oauth_config:
  redirect_urls:
    - https://scarn.example.com/api/integrations/slack/callback
  scopes:
    bot:
      - app_mentions:read
      - chat:write
      - reactions:write
      - users:read
      - channels:read
      - groups:read
      - channels:join
settings:
  event_subscriptions:
    request_url: https://scarn.example.com/api/integrations/slack/events
    bot_events:
      - app_mention
      - app_uninstalled
      - tokens_revoked
  org_deploy_enabled: false
  token_rotation_enabled: false
```

Leave **Delayed Events** off under Event Subscriptions. Set
`SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET` from
**Basic Information**; **Add to Slack** appears once all three are set. Also
set `SLACK_EVENTS_SWEEP_CRON_SECRET` for the
[Slack events sweep](/scarn/self-hosting/quickstart/#scheduled-jobs).
