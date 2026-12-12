---
title: Ask @scarn in Slack
description: Add Scarn's bot to Slack channels so anyone there can run a pipeline with @scarn and get its reply in the thread
---

Add **@scarn** to your Slack channels, and anyone there can write
`@scarn <request>` to run a pipeline of yours. A
[project automation](/scarn/guides/automations/#slack-mentions) says which
pipeline, and the run's reply posts in the thread.

## Add @scarn

Open **Project settings → Integrations → Add to Slack** and approve the app
(admins, by default). The card then walks you through:

1. **Add to Slack**: Scarn is installed in the workspace. Other projects in
   the workspace reuse it.
2. **Choose channels**: the channels @scarn answers in. A channel belongs to
   one project at most.
3. **Add @scarn to each channel**: click **Add @scarn** for a public channel;
   run `/invite @scarn` in a private one.
4. **Handle mentions**: enable an automation with an `integrations.slack.mention` rule. The
   card lists the automations that handle mentions.
5. **Try it**: post `@scarn what does this repo do?` in a chosen channel.

## Write the pipeline and the rule

The pipeline takes the request and the thread's key as input, and declares an
[output](/scarn/guides/pipelines/#output) with a string `reply`: that is what
the thread sees.

```typescript
export default definePipeline({
  key: "slack-request",
  input: z.object({ request: z.string(), threadKey: z.string() }),
  output: z.object({ reply: z.string() }),
  start: (run) => screen({ request: run.input.request }),
  flow: [
    screen.settings({ conversation: (r) => r.run.input.threadKey }).next({
      routes: [
        {
          when: (r) => equal(r.result.safe, true),
          to: (r) => answer({ request: r.input.request }),
        },
      ],
      otherwise: refused,
    }),
    answer
      .settings({ conversation: (r) => r.run.input.threadKey })
      .next(answered),
  ],
});
```

`screen` judges whether the request is safe to act on; `answer` answers it.
`refused` and `answered` are `succeed` nodes that set the `reply`, such as
`succeed("answered", (r) => ({ reply: r.result.summary }))`. Both steps name
the thread as their [conversation](/scarn/guides/pipelines/#conversation-keys),
so a later mention in the thread resumes each step's session, and screening
understands "ok, fix it then".

A project automation starts it:

```typescript
export default defineAutomation({
  key: "slack",
  scope: "project",
  rules: [
    onEvent({
      key: "answer-mentions",
      event: "integrations.slack.mention",
      to: (r) =>
        slackRequest({ request: r.mention.text, threadKey: r.thread.key }),
    }),
  ],
});
```

Push both, then turn the automation on with `scarn automations enable slack`.
Publishing fails with `AUTOMATION_SLACK_TARGET_NO_REPLY` when the pipeline's
output has no string `reply`.

## Mention it

`@scarn <request>` runs the automation's pipeline. No Scarn account is needed:
the automation starts the run, and the run page shows its Slack sender and
channel. For the first run in a thread, Scarn reacts 👀 and replies "On it"
with **View run**; a later mention in the thread gets 👀. When the run ends,
Scarn posts its `reply` with **View run**, cut at Slack's length limits. A
failed run posts ❌ and what kind of error it was; a cancelled one says who
cancelled it. A run that succeeds without a `reply` posts "The pipeline
returned no reply." A rerun or steer that completes the run again posts its new
result once.

A thread runs one request at a time. Mention @scarn in it while a run is open
and the mention waits: Scarn replies "Queued behind the previous request" and
starts it when the open one ends. Up to 10 mentions can wait per thread; past
that, only the sender is told the thread is busy. Each mention is its own run,
answered in order: mentions sent close together aren't merged. Messages
without @scarn are ignored.

A mention starts nothing, and only its sender sees why, if its channel isn't
  chosen, nothing follows @scarn, no enabled automation has an `integrations.slack.mention`
rule that matches, or the run couldn't start. A rule that targets `skip` posts
nothing at all.

## Who can use it

- **Anyone in a chosen channel can start runs**, guests included. Choosing a
  channel trusts its members.
- **The pipeline's steps decide what a run can do.** Each step's
  [repo access](/scarn/reference/sdk/#repo) and `project` grants apply; a run
  from Slack has no work item, so `self` and `children` grants don't. A step
  with `Repo.readWrite()` can push branches for anyone in the channel.
- **The channel sees the reply.** The agent writes what it's asked to; a
  screening step before the answering one is the place to refuse requests.

:::caution
Anyone in the chosen channels can start the pipeline. Keep its steps read-only
unless you mean them to push, and protect your base branch.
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
