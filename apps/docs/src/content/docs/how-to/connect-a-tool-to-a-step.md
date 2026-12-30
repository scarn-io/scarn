---
title: Give a step an MCP server
description: Ask the designer to wire a tool into a step as a connector, keep its secret out of the definition, and check it connects
---

```bash
scarn pipelines design
```

Tell the designer which tools each step needs. Every MCP server is a
[connector](/scarn/getting-started/concepts/#connector), and a step gets only
the connectors it lists under `connectors`.

## Is it in the catalog? Import it

For a service in the [connector catalog](/scarn/reference/connectors/),
import its connector from `@scarn/sdk/connectors`:

```typescript
import { datadog } from "@scarn/sdk/connectors";

// in the step
connectors: { datadog },
```

Then connect the service to the project once: in **Settings** →
**Connections**, or with
[`scarn connections connect`](/scarn/reference/cli/#scarn-connections). A
machine whose `.scarn/.env` holds its own key uses that instead.

## Anything else: the designer writes a connector

The designer defines it once in `.scarn/pipeline-builder/connectors.ts` with
[`defineConnector`](/scarn/guides/steps/#connectors), picking the `backend`:

| Your server                             | `backend`                                                                         |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| Already in your repository's MCP config | [`Mcp.ref(name)`](/scarn/guides/steps/#referencing-a-server-from-your-repository) |
| A command to launch                     | [`Mcp.local(command, { environment })`](/scarn/guides/steps/#local-servers)       |
| A URL                                   | [`Mcp.remote(url, { headers })`](/scarn/guides/steps/#remote-servers)             |

```typescript
import { Auth, defineConnector, Mcp } from "@scarn/sdk/connectors";

export const tracker = defineConnector({
  id: "tracker",
  label: "Tracker",
  description: "Read and file tickets in the internal tracker.",
  backend: Mcp.remote("https://mcp.internal.example/tracker"),
  auth: {
    token: Auth.apiKey({
      label: "API token",
      fields: { token: { label: "Token", env: "TRACKER_TOKEN" } },
      headers: { Authorization: "Bearer {token}" },
    }),
  },
});
```

With `Runtime.host()`, local commands run on the worker host, and a ref can't
be used.

## Connect it

`scarn pipelines push` sends the connector to Scarn as a
[project connector](/scarn/reference/connectors/#project-connectors). If it
has `auth`, push prints how to connect it. Connect it once, in **Settings** →
**Connections** or from your terminal:

```bash
scarn connections connect tracker
```

Or set `TRACKER_TOKEN` in a machine's `.scarn/.env` to use that machine's own
key. See [Credentials at run time](/scarn/guides/steps/#credentials-at-run-time).

:::caution
Its `id` can't be a catalog id such as `notion`: push fails with
`CONNECTOR_ID_RESERVED`. Mount the catalog connector instead. To call GitHub
as the project's GitHub App, mount the catalog's
[`githubApp`](/scarn/guides/steps/#call-github-as-the-app); your own
connector can't sign in as the App.
:::

## Secrets: you give it a name, never a value

Without `auth`, the designer reads a credential with `Env.secret("NAME")` in
`environment` or `headers`, adds the name to `.scarn/.env.example`, and tells
you to save the project secret (marked **Can be sent to workers**) or set it in
`.scarn/.env`. Never commit `.scarn/.env`. See
[Secrets](/scarn/guides/steps/#secrets).

For optional checks, use
[`severity: "warn"`](/scarn/guides/steps/#severity) so failures don't block.

## Every server must connect before the first prompt

Every server in the step's `connectors` must report `connected` within 60
seconds, before health checks and the first prompt. Otherwise the run fails
with `SCARN_CONNECTOR_UNAVAILABLE`, regardless of check severity. See
[Startup gate](/scarn/guides/environments/#startup-gate).

## Check it connects

After the push, dry-run the step:

```bash
scarn work --dry-run
```

Pick the step. It prints where each connector's credentials come from, starts
servers without `auth` and runs their
[health checks](/scarn/guides/steps/#health-checks), without running the step.
See [Dry runs](/scarn/reference/cli/#dry-runs) and
[Dry runs don't start the server](/scarn/connections/notion/#dry-runs-dont-start-the-server).
