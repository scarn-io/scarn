---
title: Connect any HTTP API
description: Serve a plain HTTP API's endpoints to agents as MCP tools, signed in with a key from project secrets or with OAuth 2
---

An HTTP connection lets steps call a plain HTTP API that has no MCP server.
You list the API's endpoints (its **operations**). Scarn serves each one to
agents as an MCP tool, sends the request and adds the API key from a project
secret or an OAuth 2 sign-in. The key stays on Scarn's servers, like every other
[MCP connection](/scarn/connections/). Workers never see it.

To the agent, an HTTP connection looks like any other MCP server. A step
mounts it with `auth: { connection: "<name>" }`, as it would Notion.

## When to use it

Use an HTTP connection only when the service has no MCP server you can use:

- If the service is one of the
  [services you can connect](/scarn/connections/#services-you-can-connect),
  connect that instead.
- If the service publishes its own MCP server, connect it from
  [the CLI](/scarn/connections/cli/), or with
  [`scarn connections add-key`](/scarn/reference/cli/#scarn-connections-add-key-name)
  if it signs in with a key.

An official server usually knows the API better than a list you write by hand.
You can still make an HTTP connection to the same API, for example for an
endpoint its MCP server lacks. When the base URL belongs to a connector in the
catalog, Scarn suggests that connector, but still saves your connection.

An HTTP connection signs in with an API key, sent in a header or in the query
string, or with [OAuth 2](#oauth-2).

## Before you start

- You need the `settings:write` and `secrets:write` permissions in the project,
  because the connection chooses where project secrets are sent.
- Save the API key as a project secret first, in project settings →
  **Secrets** (see [Project secrets](/scarn/guides/secrets/#save-a-secret)).
  The connection only names the secret. It never holds a value.

## A worked example: Acme billing

Acme's billing API lives at `https://api.acme.example/v1` and takes a bearer
key. Save the key as the project secret `ACME_TOKEN`, then write
`acme.http.json`:

```json
{
  "label": "Acme billing",
  "baseUrl": "https://api.acme.example/v1",
  "headers": { "Authorization": "Bearer {token}" },
  "fields": { "token": { "project": "ACME_TOKEN" } },
  "operations": [
    {
      "name": "list_invoices",
      "description": "List invoices, newest first. Filter by customer or status; page with starting_after.",
      "method": "GET",
      "path": "/invoices",
      "params": {
        "query": {
          "customer": {
            "type": "string",
            "description": "Customer ID, such as cus_42"
          },
          "status": {
            "type": "string",
            "enum": ["draft", "open", "paid", "void"]
          },
          "limit": { "type": "integer", "minimum": 1, "maximum": 100 },
          "starting_after": {
            "type": "string",
            "description": "Invoice ID to start after"
          }
        }
      }
    },
    {
      "name": "get_invoice",
      "description": "Get one invoice by ID, with its line items and payments.",
      "method": "GET",
      "path": "/invoices/{invoiceId}",
      "params": {
        "path": {
          "invoiceId": {
            "type": "string",
            "description": "Invoice ID, such as in_1"
          }
        }
      }
    },
    {
      "name": "refund_invoice",
      "description": "Refund a paid invoice, in full or in part. Amount is in cents.",
      "method": "POST",
      "path": "/invoices/{invoiceId}/refunds",
      "params": {
        "path": { "invoiceId": { "type": "string" } }
      },
      "body": {
        "contentType": "application/json",
        "schema": {
          "type": "object",
          "properties": {
            "amount": { "type": "integer", "minimum": 1 },
            "reason": { "type": "string" }
          },
          "required": ["amount"]
        }
      }
    }
  ]
}
```

Save it as the connection `acme-billing`:

```bash
scarn connections http save acme-billing --file acme.http.json
```

The connection is read-only, so agents get `list_invoices` and `get_invoice`.
`refund_invoice` is a `POST`, so it isn't served until you
[turn on writes](#read-only-by-default). Check a tool before a run uses it:

```bash
scarn connections http test acme-billing get_invoice --input '{"invoiceId":"in_1"}'
```

## The connection file

The file has the same shape as the connection in Scarn's API. The CLI checks
it before anything is sent and lists every problem it finds.

| Field         | Required | Description                                                                                                                                                         |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`       | No       | What Scarn shows people, such as "Acme billing". Defaults to the connection's name                                                                                  |
| `baseUrl`     | Yes      | The API's base URL. Public `https`, with no query string, fragment or credentials                                                                                   |
| `operations`  | Yes      | The endpoints served as tools, at least 1 and at most 100. See [Operations](#operations)                                                                            |
| `readOnly`    | No       | Serve only operations that don't change data. Default `true`                                                                                                        |
| `requestTool` | No       | Also offer the generic [`http_request`](#the-http_request-tool) tool. Default `false`                                                                               |
| `headers`     | One of   | Header name → template, such as `{ "Authorization": "Bearer {token}" }`                                                                                             |
| `query`       | One of   | Query key → template, such as `{ "api_key": "{key}" }`, for APIs that take the key in the URL. See [A key in the URL](#a-key-in-the-url)                            |
| `fields`      | Yes      | Field → the project secret it reads, such as `{ "token": { "project": "ACME_TOKEN" } }`. Every `{field}` in a template needs an entry, and every entry must be used |

The key needs at least one header or query template. Scarn fills each
`{field}` placeholder with its secret on every call. Saving again replaces the
whole connection.

### Operations

Each operation is one tool:

| Field         | Required | Description                                                                                                                                      |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`        | Yes      | The tool's name: snake_case, at most 64 characters, unique in the connection                                                                     |
| `description` | Yes      | What the agent reads to pick the tool. An empty one falls back to `"<METHOD> <path>"`                                                            |
| `method`      | Yes      | `GET`, `POST`, `PUT`, `PATCH` or `DELETE`                                                                                                        |
| `path`        | Yes      | Relative to `baseUrl`, starting with `/`. `{name}` marks a path parameter, as in `/invoices/{invoiceId}`                                         |
| `params`      | No       | JSON Schema for each parameter, by location: `path`, `query` and `header`, plus `required`, the query and header parameters the agent must pass  |
| `body`        | No       | `{ "contentType": "application/json", "schema": <JSON Schema>, "required"?: boolean }`. `required` defaults to `true`. A `GET` can't take a body |
| `readOnly`    | No       | Whether the operation only reads. Default `true` for `GET`, `false` otherwise                                                                    |
| `destructive` | No       | Whether it deletes or overwrites. Default `true` for a `DELETE` that isn't read-only                                                             |

Saving refuses an operation when:

- a path parameter isn't in `path`, or a `{name}` in `path` isn't a path
  parameter;
- two parameters share a name, or one is called `body` when the operation has
  a body;
- a path or header parameter is an object or an array;
- a header parameter is a credential or transport header, such as
  `Authorization`, `Cookie` or `Content-Type`, or any header or query key the
  key's templates set. Credentials come only from the connection's key.

A description under 20 characters gets a warning, because agents pick tools by
it. More than 40 operations also gets a warning: agents choose badly from long
lists, so consider splitting the API across connections, such as "Acme
billing" and "Acme users". Two HTTP connections may share a base URL. Neither
warning stops the save.

## Import from OpenAPI

If the API publishes an OpenAPI 3.0 or 3.1 spec, you can generate the
connection file from it instead of writing it by hand:

```bash
scarn connections http import-openapi https://api.acme.example/openapi.json --name acme --tag billing
```

The spec can be a file or an https URL, in JSON or YAML. The command writes
`acme.http.json`, a read-only connection with one operation per endpoint, and
sends nothing to Scarn. Review the file, then save it with
`scarn connections http save`.

- **Choose operations.** A spec with more than 40 operations needs `--tag` or
  `--operation <operationId>`. Without one, the command lists the spec's
  operations by tag and stops.
- **Names and descriptions.** Each tool name is the `operationId` in
  snake_case, or the method and path when there's no `operationId`. A missing
  or short description is flagged so you can write a better one.
- **Sign-in.** The spec's `securitySchemes` suggest the key's header or query
  template. The first suggestion that works is filled in, reading the project
  secret `<NAME>_API_KEY`. Rename that secret if you want. When the spec has
  no key but has an OAuth 2 `authorizationCode` flow, the file signs in with
  [OAuth 2](#oauth-2) instead, with the flow's URLs and scopes, the client ID
  `YOUR_CLIENT_ID` and the client secret `<NAME>_CLIENT_SECRET`. Pass
  `--auth oauth` to prefer OAuth 2 when the spec has both, or `--auth key` to
  keep the key. Other OAuth 2 flows are listed but can't be used.
- **What's left out.** Non-JSON request bodies, cookie and credential
  parameters, callbacks, remote `$ref`s and every server other than the base
  URL are left out, and each one is listed. Recursive schemas are shortened at
  the point where they refer back to themselves. Swagger 2.0 specs must be
  converted to OpenAPI 3 first, for example with `swagger2openapi`.

## Save from settings

1. Open the project's **Settings** and go to **Connections**.
2. Click **Add connection**, then **Add a custom connection**, then
   **HTTP API**.
3. Fill in the name, label and base URL, and add the operations.
4. Under **Sign-in**, choose **API key** and write the key's header or query
   templates, picking the project secret each `{field}` reads. Or choose
   **OAuth 2** and fill in its settings (see [OAuth 2](#oauth-2)).
5. Leave **Read-only** on unless steps need to write, and save. An OAuth 2
   connection then shows a **Sign in** button.

Each saved operation can be tried from the form, as
`scarn connections http test` does.

## OAuth 2

Use OAuth 2 when the API signs in with an account instead of a key. Scarn
signs in with the authorization code flow and PKCE, as a confidential client
you register with the provider, and sends the access token as
`Authorization: Bearer <token>` on every call. The connection has no key:
`headers`, `query` and `fields` stay empty.

In the connection file, `oauth` takes the place of the key:

```json
{
  "baseUrl": "https://api.acme.example/v1",
  "operations": [],
  "oauth": {
    "authorizationUrl": "https://auth.acme.example/oauth/authorize",
    "tokenUrl": "https://auth.acme.example/oauth/token",
    "revocationUrl": "https://auth.acme.example/oauth/revoke",
    "scopes": ["invoices:read", "offline_access"],
    "authorizeParams": { "prompt": "consent" },
    "client": {
      "clientId": "scarn-acme",
      "clientSecret": { "project": "ACME_CLIENT_SECRET" }
    }
  }
}
```

| Field                 | Required | Description                                                                                                                                    |
| --------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorizationUrl`    | Yes      | Where you sign in and consent                                                                                                                  |
| `tokenUrl`            | Yes      | Where Scarn exchanges the code and refreshes tokens                                                                                            |
| `revocationUrl`       | No       | Where Scarn revokes the token when you disconnect                                                                                              |
| `scopes`              | No       | The scopes to ask for. In settings, separate them with spaces or commas                                                                        |
| `authorizeParams`     | No       | Extra authorization request parameters, such as `prompt` or `audience`, at most 20. Not the ones the flow sets itself (see below)              |
| `client.clientId`     | Yes      | The client ID the provider gave you                                                                                                            |
| `client.clientSecret` | Yes      | The project secret that holds the client secret, such as `{ "project": "ACME_CLIENT_SECRET" }`. Save the secret first, or paste it in settings |

Every URL must be public `https`, with no query string, fragment or
credentials. `authorizeParams` can't set `response_type`, `client_id`,
`redirect_uri`, `state`, `code_challenge`, `code_challenge_method`,
`resource` or `scope`. A connection that has signed in can't change its base
URL or OAuth settings until it is disconnected.

### Register Scarn with the provider

Create a confidential (web) OAuth client with the authorization code grant,
and allow two redirect URIs:

- `<Scarn URL>/api/oauth/mcp/callback`, for signing in from the web app. The
  OAuth 2 settings in the form show the exact URI for your server.
- `http://127.0.0.1/callback`, on any port, for signing in with the CLI. If
  the provider can't allow any port, allow `http://127.0.0.1:28418/callback`.

Then save the client secret as a project secret and put the client ID in the
connection.

### Sign in

Saving an OAuth 2 connection doesn't sign it in, and it serves nothing until
someone does. Whoever signs in lends their account to every step in the
project that uses the connection.

- **Web app:** after saving, click **Sign in to Acme** (the button names the
  connection's label). The provider opens in a new tab. Finish there, come
  back, and the dialog shows **Connected**. To sign in again later, open the
  connection from **Connections**, click **Reconnect acme**, then
  **Reconnect to Acme**. **Edit acme** changes its settings.
- **CLI:** run `scarn connections connect <name>`. It opens the provider in
  your browser and waits for the redirect on your machine.

### Refresh, reconnect and revoke

Scarn refreshes the access token before it expires, when the provider issued
a refresh token. When the API answers a call with 401, Scarn refreshes once
and resends the request. A second 401, or a 401 for a token that can't be
refreshed, moves the connection to **Needs reconnecting** with the reason
`token_rejected`. Calls fail with a message to reconnect until someone signs
in again, from the web app or with `scarn connections connect <name>`.

Disconnecting deletes the tokens and, when the connection has a
`revocationUrl`, asks the provider to revoke them.

Some providers issue no refresh token, or no `expires_in`:

- **No refresh token:** the access token is used until the API rejects it.
  Then the connection needs reconnecting. Ask for a scope such as
  `offline_access` if the provider offers one.
- **No expiry:** the token is treated as valid until the API rejects it or
  the connection's reconnect-by date, 180 days after signing in.

## Use the connection in a step

Mount it like any connection, with `auth: { connection: "<name>" }` in its
[`defineMcp`](/scarn/reference/sdk/#definemcp). The server's URL must be the
connection's base URL. If your repository's MCP config defines the server
(see [repository references](/scarn/guides/steps/#referencing-a-server-from-your-repository)),
for example in `.opencode/opencode.json`:

```json
{
  "mcp": {
    "acme-billing": {
      "type": "remote",
      "url": "https://api.acme.example/v1"
    }
  }
}
```

reuse it:

```typescript
const acme = defineMcp({
  type: "ref",
  name: "acme-billing",
  auth: { connection: "acme-billing" },
});
```

Otherwise, write it inline:

```typescript
const acme = defineMcp({
  type: "remote",
  name: "acme-billing",
  url: "https://api.acme.example/v1",
  auth: { connection: "acme-billing" },
});
```

The base URL isn't an MCP server itself: only runs, through Scarn, see it as
one. An MCP client outside Scarn that reads the same config entry can't use
it, so the inline form is usually simpler.

Scarn checks the URL against the connection's base URL when a run starts, as
it does for other connections. See
[Use the connection in a step](/scarn/connections/notion/#use-the-connection-in-a-step)
for the rules.

## What the agent sees

Each served operation is one tool with the operation's name and description.
Its input is one flat object: path, query and header parameters by name, plus
`body` when the operation takes one. For `refund_invoice`:

```json
{ "invoiceId": "in_1", "body": { "amount": 500, "reason": "duplicate" } }
```

Path parameters are always required; query and header parameters only when
`params.required` lists them. An unknown name or a value of the wrong type is
refused before anything is sent.

Each tool is marked as reaching outside Scarn, and as read-only or destructive
from the operation's `readOnly` and `destructive`.

Every request stays under `baseUrl`. Path parameters are percent-encoded and
may not hold `/`, `\` or a dot segment.

## Read-only by default

A new connection serves only read-only operations. Agents don't see the other
operations, and a call that names one is refused:
"`refund_invoice` changes data, and this connection is read-only. A project
admin can turn on writes for it."

To serve them too, set `"readOnly": false` in the file, or pass
`--allow-writes` when saving (it overrides the file):

```bash
scarn connections http save acme-billing --file acme.http.json --allow-writes
```

In settings, turn off **Read-only**. The form lists the operations this
unlocks.

## Results

Every result starts with a line saying the text below it is data returned by
the API, not instructions. That doesn't stop a response from trying to steer
the agent, so keep connections read-only unless steps need to write, and
review what your steps do with what they read.

After that line come the request (`GET https://…/invoices → HTTP 200 OK`), the
`Link` header if the API sent one, and the response body. A result holds at
most 64 KiB of text:

- **A body under the limit** is returned as it came.
- **A JSON body over the limit** is shrunk by structure: Scarn keeps the
  top-level values and pagination fields (`next`, `next_cursor`, `cursor`,
  `has_more`, `page`, `total`, `links`), keeps as many items of the largest
  array as fit, and cuts long strings in them to 2 KiB. A note at the end says
  how many items it kept, the last kept item's `id`, and the response's
  cursor when it has one, so the agent can ask for the next page.
- **Other text over the limit** is cut, with a note giving the original size.
- **Other content types**, such as images or PDFs, come back as a short
  description of the type and size.

The key's values are removed from every result and error, including any URL
it echoes.

### Errors

| What happened                                                                 | What the agent gets                                                                           |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The API answered with a `4xx` or `5xx` status (other than `401`)              | A tool error with the status and the response body, shrunk as above                           |
| The API answered `401`                                                        | A tool error: "Acme billing refused this connection's key. Ask a project admin to update it." |
| The API didn't answer within 10 seconds, or couldn't be reached               | A tool error saying so                                                                        |
| The API answered with a redirect                                              | A tool error. Redirects aren't followed                                                       |
| An unknown tool, input that doesn't fit, or a write on a read-only connection | The call is refused before anything is sent                                                   |

After a `401`, the connection's card in settings says **Key rejected**, with
**Save a new key**. Update the project secret, then save the connection
again; saving clears the flag. A `403` is an ordinary tool error: it usually means the key can't do that one
thing.

## A key in the URL

Some APIs only take a key in the query string, as `?api_key=…`. Declare it in
`query`, and Scarn adds it to every request:

```json
{
  "query": { "api_key": "{key}" },
  "fields": { "key": { "project": "ACME_KEY" } }
}
```

:::caution
A key in the URL may end up in the provider's own access logs. Use a header if
the API accepts one.
:::

The CLI prints the same note when you save, and settings shows it in the form.

## The `http_request` tool

Set `"requestTool": true` to also offer `http_request`, which sends a request
to any path under `baseUrl`. Its input is `method`, `path`, optional `query`,
and `body` (not sent with `GET`). On a read-only connection it can only use
`GET`.

It's off by default. Without a schema the agent guesses the parameters, so
use it only as a fallback for endpoints your operations don't cover.

## Limits

- At most 100 operations per connection, with a warning above 40.
- `baseUrl` must be public `https`: no `localhost`, `.local` or `.internal`
  hosts, no private or link-local IP addresses, and only `baseUrl`'s origin is
  reached.
- Redirects aren't followed.
- Request bodies are JSON. Responses are shown as text when they're JSON or
  text, and described otherwise.

See [`scarn connections http save`](/scarn/reference/cli/#scarn-connections-http-save-name)
and [`scarn connections http test`](/scarn/reference/cli/#scarn-connections-http-test-name-tool)
for every flag.
