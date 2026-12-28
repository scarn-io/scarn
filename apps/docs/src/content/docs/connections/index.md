---
title: MCP connections
description: What a project's MCP connection is, which services you can connect, and how steps refer to a connection by name
---

An MCP connection links a project to a hosted MCP server through that
service's own sign-in. Scarn keeps the access the service grants on its
servers, so nobody pastes a token into Scarn or onto a worker. A step that
mounts a [connector](/scarn/reference/connectors/) with `auth` calls the
service through Scarn with the connection named by the connector's `id`.

## Services you can connect

| Service                                                                     | Name                       | MCP URL                                        |
| --------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------- |
| [Notion](/scarn/connections/notion/)                                        | `notion`                   | `https://mcp.notion.com/mcp`                   |
| [Cloudflare Observability](/scarn/connections/cloudflare/)                  | `cloudflare-observability` | `https://observability.mcp.cloudflare.com/mcp` |
| Linear                                                                      | `linear`                   | `https://mcp.linear.app/mcp`                   |
| Sentry                                                                      | `sentry`                   | `https://mcp.sentry.dev/mcp`                   |
| Neon                                                                        | `neon`                     | `https://mcp.neon.tech/mcp`                    |
| PostHog                                                                     | `posthog`                  | `https://mcp.posthog.com/mcp`                  |
| Stripe                                                                      | `stripe`                   | `https://mcp.stripe.com`                       |
| Netlify                                                                     | `netlify`                  | `https://netlify-mcp.netlify.app/mcp`          |
| Atlassian                                                                   | `atlassian`                | `https://mcp.atlassian.com/v2/mcp`             |
| [Google Docs](/scarn/reference/connectors/#google-docs-sheets-and-slides)   | `google-docs`              | `https://docsmcp.googleapis.com/mcp/v1self`    |
| [Google Sheets](/scarn/reference/connectors/#google-docs-sheets-and-slides) | `google-sheets`            | `https://sheetsmcp.googleapis.com/mcp/v1self`  |
| [Google Slides](/scarn/reference/connectors/#google-docs-sheets-and-slides) | `google-slides`            | `https://slidesmcp.googleapis.com/mcp/v1self`  |
| [Healthchecks.io](/scarn/reference/connectors/#healthchecksio)              | `healthchecks`             | `https://healthchecks.io/api/v3` (HTTP API)    |
| [GitLab](/scarn/reference/connectors/#gitlab)                               | `gitlab`                   | `https://gitlab.com/api/v4/mcp`                |
| [Supabase](/scarn/reference/connectors/#supabase)                           | `supabase`                 | `https://mcp.supabase.com/mcp`                 |
| [Grafana](/scarn/reference/connectors/#grafana)                             | `grafana`                  | `https://mcp.grafana.com/mcp`                  |
| [PagerDuty](/scarn/reference/connectors/#pagerduty)                         | `pagerduty`                | `https://mcp.pagerduty.com/mcp`                |
| [Airtable](/scarn/reference/connectors/#airtable)                           | `airtable`                 | `https://mcp.airtable.com/mcp`                 |
| [Discord](/scarn/reference/connectors/#discord)                             | `discord`                  | `https://discord.com/api/v10` (HTTP API)       |

You can connect these from settings or from the CLI. Any other remote MCP
server in your repository's MCP config, such as
[Slack](/scarn/connections/slack/), can be connected from the CLI; see
[Connect from the CLI](/scarn/connections/cli/).

A plain HTTP API with no MCP server can be connected too: you list its
endpoints, and Scarn serves each one to agents as a tool and adds the API key
from a project secret. See [Connect any HTTP API](/scarn/connections/http-apis/).

## Names and labels

Each connection has two names:

- **The name** is the `id` of the connector a step mounts to use it, such as
  `notion`. It's lowercase letters, digits and hyphens, at most 63 characters,
  and unique in the project. A connection added from settings takes the
  service's name from the table above; one added from the CLI takes the name
  you give it.
- **The label** is what Scarn shows people, such as "Notion", in settings, in
  `scarn pipelines push` output and in error messages.

Steps refer to a connection by name, not to one particular sign-in, so you
don't need to edit a step after you reconnect, or after you disconnect and
connect again.

## One connection per MCP URL

A project has at most one connection to each MCP URL. That way there is never
a question of which connection a step's URL belongs to. To act as a different
account, reconnect the existing connection.

## Add a connection

You need `secrets:write` in the project (see
[Project secrets](/scarn/guides/secrets/#save-a-secret)).

1. Open the project's **Settings** and go to **Connections**.
2. Click **Add connection** and choose the service. The menu lists only
   services the project isn't connected to yet.
3. Read the disclosure, sign in to the service and approve access, then come
   back and click **Confirm**.

Or, from the repository in a terminal:

```bash
scarn connections connect notion
```

See [Connect from the CLI](/scarn/connections/cli/).

Each connection gets its own card in **Connections**, with its state, the
account where the service says which one signed in, and buttons to reconnect
or disconnect. Every project member can see the cards; only members with
`secrets:write` can change them.

The service pages cover the details:
[Connect Notion](/scarn/connections/notion/) walks through connecting,
reconnecting, disconnecting and what each run does, and
[Connect Cloudflare Observability](/scarn/connections/cloudflare/) covers what's
different for Cloudflare, and [Connect Slack](/scarn/connections/slack/) covers
connecting Slack with a Slack app from your MCP config.

## Use a connection in a step

Mount the connector the connection was made from in the step's
`connectors`: a catalog connector from `@scarn/sdk/connectors`, or your own
[`defineConnector`](/scarn/guides/steps/#connectors) with `auth`, whose `id`
is the connection's name. See
[Give a step an MCP server](/scarn/how-to/connect-a-tool-to-a-step/).

Scarn checks the URL against the connection when a run starts, and
`scarn pipelines push` reports a mismatch earlier when the connection already
exists. See [Use the connection in a step](/scarn/connections/notion/#use-the-connection-in-a-step)
for the full rules.
