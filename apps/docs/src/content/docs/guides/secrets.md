---
title: Project secrets
description: Save credentials in Scarn and hand them to steps at run time
---

A **project secret** is a named value saved in Scarn, such as an API key. An
environment asks for it by name with a `secret` variable. At run time the worker
reads the value from its own `.scarn/.env` first, and asks Scarn only for the
names it doesn't have. Scarn sends a value to a worker only if the secret is
marked **Can be sent to workers**. A team can then share one credential without
copying it onto every worker.

## Save a secret

Open the project's **Settings** and go to **Secrets**. The table lists each
secret's name, the last four characters of its value (`••••abcd`), whether it
can be sent to workers, who updated it and when, when a run last used it, and
when it was last sent to a worker. From there you can add a secret, replace its
value, change whether it can be sent to workers, rename it or delete it.

- **Names** use environment-variable syntax, `[A-Z_][A-Z0-9_]*`, up to 100
  characters. Names starting with `SCARN_` and other
  [reserved names](/scarn/reference/sdk/#env) are rejected. A name is unique in
  the project.
- **Values** are write-only. No page or API route returns a saved value.
- **Rename and delete** warn you first. An environment that still uses the old
  name fails to start on any worker that doesn't set that name in its own
  `.scarn/.env`.

| Role                                      | Can see names (`secrets:read`) | Can add, change or delete (`secrets:write`) | Can receive values on a worker (`secret-values:read`) |
| ----------------------------------------- | ------------------------------ | ------------------------------------------- | ----------------------------------------------------- |
| Admin (the project's creator starts here) | Yes                            | Yes                                         | Yes                                                   |
| Write                                     | Yes                            | No                                          | Yes                                                   |
| Read                                      | Yes                            | No                                          | No                                                    |
| Visitor to a public project               | No                             | No                                          | No                                                    |

`secrets:write` also covers whether a secret can be sent to workers, so only
Admins can change that.

## Sending values to workers

Each project secret has a setting, **Can be sent to workers**. It is off for new
secrets, and the table shows such a secret as **Relay only**. To change it, use
**Change worker access** on the secret's row, or tick the box when you add the
secret.

When a worker asks Scarn for a secret, Scarn checks, in order:

1. The run's step references the name. Otherwise the whole request is refused
   with `SECRET_NOT_REFERENCED`.
2. The project has a secret by that name. Otherwise it's missing.
3. The secret can be sent to workers. Otherwise it's withheld.
4. The user whose worker claimed the run holds `secret-values:read`. Otherwise
   it's withheld.

A withheld secret fails the run before anything launches with
`SCARN_SECRET_WITHHELD`. The message names each secret and its fix:

```
Scarn withheld project secrets this step needs: NPM_TOKEN. NPM_TOKEN: Turn on "Can be sent to workers" for NPM_TOKEN in Settings → Secrets, or set NPM_TOKEN in this machine's .scarn/.env.
```

When the claiming user's role is the cause, the fix reads `Your project role
can't receive secret values. Ask an admin, or set NAME in .scarn/.env.`

A value in the worker's own `.scarn/.env` needs none of these checks. Scarn is
never asked for it, so it's never withheld or recorded.

[Connections](/scarn/reference/cli/#scarn-connections) are not affected. Scarn
reads their secrets on the server whether or not they can be sent to workers.

### Delivery record

Scarn records every value it sends to a worker: the secret, the run, the user,
the machine and the time. It keeps each record for 90 days. The **Last sent**
column shows the latest one, for example `2 hours ago · alice · alice-mbp`.

## Use a secret in an environment

Use [`Env.secret`](/scarn/reference/sdk/#env) in a named environment's `vars`
or in an inline environment. The record key is the variable name; the argument
is the secret name:

```typescript
export const staging = defineEnvironment({
  name: "staging",
  vars: {
    DD_API_KEY: Env.secret("DD_API_KEY"),
    DB_PASSWORD: Env.secret("STAGING_DB_PASSWORD", { applies: "both" }),
  },
});
```

Only the secret's name is stored in the definition. A `secret` variable has no
`default` and is always masked. See [`Env`](/scarn/reference/sdk/#env) for the
`applies` scopes.

## Where the value comes from

For each `secret` variable, the worker looks up the **secret name**:

1. In the project's `.scarn/.env` on the worker. A value there wins, so a
   developer can use their own key without touching the shared one.
2. Otherwise in Scarn. The worker makes one request per run, for the names
   `.scarn/.env` didn't have. Scarn returns only secrets that the run's
   environment names in a `secret` variable (the named environment version the
   run uses, or the step's inline environment) or that the step's MCP servers
   name in their own `secret` variables. A request for any other secret is refused.
   Scarn sends a value only if the secret can be sent to workers and the
   claiming user may receive it; see
   [Sending values to workers](#sending-values-to-workers).

The worker's `process.env` is not read for `secret` variables. It still is for
`worker` variables.

Values are kept in memory for that run only. A changed value in Scarn applies
from the next run.

If a name is in neither place, or the request to Scarn fails, the run stops
before anything launches with `SCARN_ENVIRONMENT_UNRESOLVED`. See
[Failure codes](/scarn/guides/environments/#failure-codes).

## How values reach the step

- **Containers:** each value is passed as `docker exec -e NAME`, with the value
  in the `docker` process's own environment. It never appears in the command
  line, `devcontainer.json`, the OpenCode config or on disk.
- **Host runs:** the value is set in the environment of the OpenCode process
  the worker starts.
- **Setup:** values with `applies: "setup"` or `"both"` go to the environment
  of `devcontainer up`.
- **Logs:** every value is registered with the log masker before the runtime
  starts. Values shorter than 4 characters are not masked.

The run record lists each variable's source (`value`, `worker`,
`secret:worker` or `secret:scarn`), never its value.
[`scarn work --dry-run`](/scarn/reference/cli/#what-a-dry-run-tests) shows
where each secret would come from and never fetches one:

```
Secret DB_PASSWORD (STAGING_DB_PASSWORD): will request from Scarn
Secret DD_API_KEY: from .scarn/.env
```

It also warns about each secret Scarn would withhold. See
[What a dry run tests](/scarn/reference/cli/#what-a-dry-run-tests).

## Your own secrets

A **user secret** is a named value only you own, such as your own API key for a
service. Open **Account** from the profile menu and go to **Secrets**. The
**Secrets** table lists each one's name, the last four characters of its value,
when you created it and when it was last used. From there you can add, rename
or delete one. Below it, **API keys** lists the Jira, GitHub and Bitbucket
tokens your integrations pick from.

- **Names** follow the same syntax as project secret names,
  `[A-Z_][A-Z0-9_]*`, and are unique among your user secrets.
- **Values** are write-only and encrypted. No page or API route returns them.
- **Only you** can see, rename or delete them. Project members, admins
  included, never see them.

A user secret is not given to runs by name the way a project secret is.

## What secrets do not protect against

:::caution[Read this before you save a secret]

- **There is no approval step.** Any run in the project can use a secret that
  can be sent to workers, including runs on pull-request branches. A branch
  that adds a `secret` variable gets the value on its next run.
- **An agent can read any value sent to its worker.** Masking hides values in
  logs only. The agent can run `env` and see them, and may repeat them in its
  output. So can anyone with access to the worker's machine.

Turn on **Can be sent to workers** only for credentials you are willing to give
to every step in the project and every member who can run a worker. Scope them
as narrowly as the service allows, for example a read-only key.
:::
