---
title: Ask @scarn in Slack
description: Add Scarn's bot to Slack channels so anyone there can start a chat with @scarn and get the answer in the thread
---

Add **@scarn** to your Slack channels, and anyone there can write
`@scarn <request>` to start a [chat](/scarn/how-to/chats/) about your repo.
Scarn answers in the thread.

## Add @scarn

Open **Project settings → Integrations → Add to Slack** and approve the app
(admins, by default). The card then walks you through:

1. **Add to Slack**: Scarn is installed in the workspace. Other projects in
   the workspace reuse it.
2. **Choose channels**: the channels @scarn answers in. A channel belongs to
   one project at most.
3. **Add @scarn to each channel**: click **Add @scarn** for a public channel;
   run `/invite @scarn` in a private one.
4. **Try it**: post `@scarn what does this repo do?` in a chosen channel.

## Mention it

`@scarn <request>` starts a chat. No Scarn account is needed: the integration
starts the chat, and the message shows its Slack sender's name. Scarn reacts
👀, replies "On it" with a link, then posts the agent's answer, with any branch
it pushed. A failed run posts ❌ with **View run** and **Retry**; a cancelled
one says who cancelled it.

The thread is one conversation. Mention @scarn in it again, even a week later,
and the agent answers with the whole thread as context. Messages without
@scarn are ignored. Replies typed in Scarn reach the agent but don't appear in
Slack; their answers do.

A mention starts nothing, and only its sender sees why, if its channel isn't
chosen, nothing follows @scarn, the settings below don't work, or a
concurrency limit is full.

## Choose its settings

**Chat settings** on the card are the
[chat defaults](/scarn/how-to/chats/#set-the-chat-defaults) fields. Each uses
the project default or its own value. Changes apply to new threads only.

## Let it push

@scarn starts read-only: **Agent can push** is off for Slack even when the
project's chats can push. The agent answers and proposes changes.

Turn it on and the agent pushes a feature branch and names it in its answer.
Later mentions in the thread continue on that branch. See
[Git and branches](/scarn/how-to/chats/#git-and-branches).

:::caution
Anyone in the chosen channels can then ask the agent to push branches to this
repo. Protect your base branch.
:::

## Who can use it

- **Anyone in a chosen channel can start runs**, guests included. Choosing a
  channel trusts its members.
- **The channel sees the agent's answers.** The agent writes what it's asked
  to.
- **The agent can read any Task in the project**, including other chats. See
  [What a chat can read](/scarn/how-to/chats/#what-a-chat-can-read).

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
