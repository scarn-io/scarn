---
title: Connect GitHub, Bitbucket or Jira
description: Connect GitHub, Bitbucket or Jira so incoming issues become work items
---

An integration keeps work items flowing into a project without anyone creating
them by hand. You usually pick one on the **Issues** step when you
[create a project](/scarn/how-to/create-a-project/). You can also connect one
later from **Project → Settings → Integrations**, which every project has,
including one created with **Skip for now**.

This page covers issue trackers. To start pipelines from CI, PRs or raw issue
events, see [Start automations from GitHub](/scarn/how-to/github-events/).
For Slack requests, see [Ask @scarn in Slack](/scarn/how-to/slack/).

The GitHub App is the recommended path: issue changes reach Scarn instantly,
in the background, for as long as the integration is connected. Everything
else (a GitHub token, Bitbucket, Jira) uses your own token, so it syncs when
you click **Sync now**. Jira and GitHub-token projects can also
[import on a schedule](#import-on-a-schedule) from your own worker.

Every work item has a top-level `state`, either `open` or `closed`, that
tracks whether the source issue is still open. Each integration maps its own
lifecycle onto it (see the tables below). Work items you create by hand start
`open`, and you can set `state` through the API.

When creating a project with an issue tracker, choose issues **updated within
the last 7, 30 or 180 days** for the first import (30 days by default). This
filters by last update, not creation date or an exact ticket count. The create
request waits for this import to finish. A smaller range can make setup faster,
but older untouched issues won't be imported by later incremental syncs.
Integrations connected later from Settings also default to 30 days.

## GitHub

There are two ways to connect a GitHub repository: the GitHub App, or your own
personal access token. Both create the same work items.

### Connect the GitHub App

Connecting GitHub installs a GitHub App on your account or organization,
rather than an OAuth login. You'll be sent to GitHub to approve it, choosing
**All repositories** or **Selected repositories** on GitHub's own installation
screen. When you're creating a project, Scarn links the repository you
entered. From **Settings → Integrations → Connect GitHub**, Scarn lets you
pick which of the repos that installation covers to link into this project.

Installing needs admin rights on the repository or organization. If you don't
have them, ask an admin to install it, or
[use a token](#connect-github-with-a-token).

If GitHub requests updated App permissions, an installation owner must approve
them before the newly required events arrive. Self-hosters should check the
[App permissions and event subscriptions](/scarn/self-hosting/github-app/#permissions).

The App also gives runs [repo access](/scarn/guides/repo-access/): workers
clone and push the repos it covers with short-lived tokens instead of their
own git credentials. Its card under **Settings → Integrations** lists those
repos under **Repo access**, and asks an owner to approve the **Contents**
permission if GitHub hasn't granted it yet.

Once linked, GitHub sends Scarn a webhook whenever an issue changes, so work
items update within seconds:

|                 |                                                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cadence         | Instant, via webhooks — an issue being opened, edited, closed, reopened, labeled, unlabeled, assigned, or unassigned updates its work item right away |
| Backstop        | A daily sync catches anything a webhook missed                                                                                                        |
| First sync      | Looks back 30 days when created in the wizard (7 or 180 selectable); 30 days when connected from Settings                                             |
| What's ingested | Issues only — pull requests are filtered out                                                                                                          |

Each GitHub issue maps to a work item like this:

| Work item field                      | Source                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `title`                              | Issue title                                                                                               |
| `description`                        | Issue body (or a placeholder if empty)                                                                    |
| `url`                                | Issue URL                                                                                                 |
| `state`                              | `closed` when the issue is closed, otherwise `open`. Closing or reopening the issue updates it right away |
| `fields.state`, `fields.stateReason` | GitHub's raw issue state and close reason. GitHub issues have no separate status or issue-type concept    |
| `fields.labels`, `fields.assignees`  | Issue labels and assignees                                                                                |

:::tip[No repos to pick from?]
If the installation was granted access to zero repos (or not the one you
wanted), add it on GitHub's side first — from the installation's settings, or
by reconnecting and choosing more repos — then connect again.
:::

### Connect GitHub with a token

A personal access token connects one repository with your own GitHub access,
with no App to install. Use it when you can't install the App. The trade-off:
there are no webhooks or daily sync. Issues arrive when someone clicks **Sync
now**, and each sync asks for a token, or on a schedule you
[add yourself](#import-on-a-schedule).

1. Click **Create a GitHub token** in Scarn. It opens GitHub's fine-grained
   token form with the name, the longest expiry (366 days), the repository's
   owner, and **Metadata** read and **Issues** read & write already filled in:
   - Under **Repository access**, choose **Only select repositories** and pick
     this repository. GitHub can't pre-select it for you.
   - Prefer a **classic token**? Create one on your
     [GitHub tokens page](https://github.com/settings/tokens) with the `repo`
     scope.
   - Your organization may need to approve a fine-grained token, or you may
     need to authorize a classic one for SSO, before it can see the repository.
2. Choose **GitHub token** on the **Issues** step of a new project, or
   **Connect GitHub with a token** under **Settings → Integrations**.
3. Paste the token, decide whether to
   [save it](/scarn/how-to/create-a-project/#save-the-token-or-not), and
   click **Check and continue** (or **Check and connect**).

Scarn checks the token against this repository only. If GitHub says no, the
error says whether the token was rejected or just can't see the repository,
and nothing is created or saved. Issues map to work items the same way as
with the App.

### GitHub in steps: GitHub App or GitHub MCP

Steps can call GitHub through two [catalog connectors](/scarn/reference/connectors/).
**Settings → Connections** shows both, as **GitHub App** and **GitHub MCP**:

|            | GitHub App (`github-app`, import `githubApp`)                                                           | GitHub MCP (`github-mcp`, import `githubMcp`)        |
| ---------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Talks to   | GitHub's REST API                                                                                       | GitHub's own MCP server                              |
| Acts as    | The Scarn bot, through the project's App installation                                                   | The person who signed in, or the token's owner       |
| Sign-in    | Nothing to do: installing the App connects it                                                           | OAuth or a personal access token                     |
| Offers     | 27 operations on a repo: check runs, commit statuses, pull requests and reviews, issues, comments, labels, Actions runs. Also the GitHub [events](/scarn/guides/automations/#github-events) an automation can start on | GitHub's MCP tools, as broad as the signed-in access |
| Use it for | Bot replies and checks on repos the App covers                                                          | Anything else, as a person                           |

**Installing the [GitHub App](#connect-the-github-app) connects `github-app`.**
There's no separate sign-in and no Disconnect: uninstalling the App
disconnects it. Each call works out which installation covers its
`owner/repo` and gets a short-lived token for that one repo and the one
permission the operation needs. A call fails, and the step sees a tool error,
when:

| Error                              | Why                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_APP_NOT_INSTALLED`         | The project has no GitHub App installation. The run fails before it starts                                          |
| `GITHUB_APP_REPO_NOT_COVERED`      | None of the project's installations covers the repo. Add it on GitHub's side                                        |
| `GITHUB_APP_PERMISSION_MISSING`    | The installation hasn't approved the permission the operation needs. The error names it; an owner approves it on GitHub |
| `GITHUB_APP_INSTALLATION_INACTIVE` | The installation is suspended                                                                                       |
| `GITHUB_APP_NOT_CONFIGURED`        | The server has no GitHub App set up. Self-hosters: [use your own GitHub App](/scarn/self-hosting/github-app/)        |

Writes through `github-app` act as the Scarn bot on any repo the project's
App covers, for any run in the project. They never change code: the
connector never asks for **Contents: write**, and pushing stays with
[repo access](/scarn/guides/repo-access/).

`github-mcp` was called `github` before. Existing connections were renamed,
and steps that still name `github` keep working; the `github` import is a
deprecated alias of `githubMcp`.

See [Call GitHub as the App](/scarn/guides/steps/#call-github-as-the-app) for
a step that comments on an issue.

## Bitbucket

Bitbucket Cloud repositories (`bitbucket.org`) connect with an Atlassian API
token, using the repository's own Bitbucket issue tracker. App passwords and
Bitbucket Data Center aren't supported. Like any token-based integration, it's
**manual only**: every **Sync now** asks for a token, and nothing syncs on a
schedule.

1. On your
   [Atlassian API tokens page](https://id.atlassian.com/manage-profile/security/api-tokens),
   choose **Create API token with scopes**, pick Bitbucket, and give it these
   scopes:
   - `read:repository:bitbucket`
   - `read:issue:bitbucket`
   - `write:issue:bitbucket`
   - `read:user:bitbucket`
2. Choose **Bitbucket token** on the **Issues** step of a new project, or
   **Connect Bitbucket** under **Settings → Integrations**.
3. Enter your Atlassian account email and the token, decide whether to
   [save it](/scarn/how-to/create-a-project/#save-the-token-or-not), and
   click **Check and continue** (or **Check and connect**).

If the repository's issue tracker is turned off, Scarn says so and offers
Jira instead. Many Bitbucket teams track their work there.

|             |                                                                               |
| ----------- | ----------------------------------------------------------------------------- |
| Cadence     | Manual: **Sync now**                                                          |
| First sync  | Looks back 30 days in the wizard (7 or 180 selectable); 30 days from Settings |
| Later syncs | Issues updated since the last sync                                            |

Each Bitbucket issue maps to a work item like this:

| Work item field                                      | Source                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`                                              | Issue title                                                                                                                                 |
| `description`                                        | Issue content (or a placeholder if empty)                                                                                                   |
| `url`                                                | Issue URL                                                                                                                                   |
| `state`                                              | `open` when the issue is `new`, `open` or `on hold`; `closed` for any other state (`resolved`, `closed`, `invalid`, `duplicate`, `wontfix`) |
| `fields.state`, `fields.kind`, `fields.priority`     | Bitbucket's own issue state, kind (bug, task, …) and priority                                                                               |
| `fields.reporter`, `fields.assignee`, `fields.votes` | Display names and vote count                                                                                                                |

## Jira

Jira works with a repository on any host. Connecting it takes a base URL and
one or more project keys — there's no install flow or app to authorize. Choose
**Jira** on the **Issues** step of a new project (which also asks for a key, to
check the site and run the first sync), or **Connect Jira** under **Settings →
Integrations**. The integration doesn't store an email or token: each person
who syncs or posts to Jira uses their own Jira API key, and every **Sync now**
asks for one. To keep issues arriving without clicking anything,
[import on a schedule](#import-on-a-schedule).

### Save a Jira API key

1. Create an API token on your
   [Atlassian API tokens page](https://id.atlassian.com/manage-profile/security/api-tokens).
2. In Scarn, open **Account → Secrets** and, under **API keys**, fill in **Add Jira API
   key**: a name (for example `Work Jira`), your Atlassian email (for example
   `user@example.com`), the token, and an expiry date.
3. Set the expiry date to the date Atlassian shows for the token, then click
   **Save API key**.

Saved keys are encrypted. You can't view a key again after saving it; the list
shows only its last four characters, its email, its expiry, and when it was
last used. You can rename or delete a key from the same page.

GitHub tokens and Bitbucket API tokens are saved the same way, with **Add
GitHub token** and **Add Bitbucket API token** on the same page, or straight
from the token form when you connect.

### Use a key

When you click **Sync now** on a Jira integration, or approve a comment that
will be posted to Jira, Scarn asks which key to use. GitHub token and
Bitbucket integrations work the same way. The key you used most
recently is picked by default, or your newest key if you haven't used any.

To use a key you haven't saved, choose **Paste a key instead** and enter your
Atlassian email and API token. A pasted key is used only for that request and
is never stored.

When a comment you approve embeds a recording or screenshot, Scarn uploads
the file to the Jira issue as an attachment with the key you chose, so that
key's account needs permission to add attachments to the issue. GitHub and
Bitbucket comments link to files in Scarn instead of uploading them. See
[What each platform shows](/scarn/guides/steps/#what-each-platform-shows).

### Expiry

Atlassian tokens always expire, so every saved key has an expiry date that
should match the token's. A key is marked **Expiring soon** when it expires in
14 days or less. Once it has expired it can't be used: it's greyed out in the
picker, and you'll need to create a new token and save it as a new key.

Jira issues carry more structure than GitHub's, since Jira has real
status/issue-type fields:

| Work item field                                        | Source                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `title`                                                | Issue summary                                                                     |
| `description`                                          | Issue description (converted from Jira's rich-text format)                        |
| `url`                                                  | Issue URL                                                                         |
| `state`                                                | `closed` when the issue's status is in Jira's **Done** category, otherwise `open` |
| `fields.status`, `fields.issueType`, `fields.priority` | Jira's own fields. `fields.status` is the status name, such as `In Review`        |
| `fields.*` (custom)                                    | Any Jira custom fields, resolved to their human-readable names                    |

:::note[Older Jira issues]
Jira syncs only pick up issues updated since the last sync. A work item synced
before `state` existed stays `open` until its Jira issue is next updated, even
if that issue is already Done.
:::

## Import on a schedule

Scarn's server never syncs Jira or a GitHub token in the background. Instead,
add an import step from the SDK's library and a schedule that runs it. It runs
on a teammate's [worker](/scarn/guides/workers/), as that teammate, so issues
arrive only while a worker for the project is online, and that teammate needs
**write** access to work items in the project.

Put this in a `.ts` file in `.scarn/pipeline-builder/`, for example
`issue-import.ts`. **Export the step by name from this file**: the worker
re-imports the file to find the step.

```typescript
import { defineAutomation } from "@scarn/sdk/automations";
import { jiraIssueImport } from "@scarn/sdk/library/jira";

export const importJira = jiraIssueImport({
  key: "import-jira",
  site: "https://acme.atlassian.net",
  projectKeys: ["ABC"],
});

export default defineAutomation({
  key: "jira-import",
  title: "Jira import",
  scope: "project",
  rules: [jiraIssueImport.schedule(importJira)],
});
```

By default it signs in to Jira with the project's **Atlassian** connection:
add it from the [Connections](/scarn/connections/) page and sign in in the
browser. To use an API token instead, save it as a
[project secret](/scarn/guides/secrets/) and pass:

```typescript
auth: {
  type: "apiKey",
  email: "bot@acme.com",
  token: Env.secret("JIRA_API_TOKEN"),
},
```

Import `Env` from `@scarn/sdk/steps`. Create the token with
**Create API token with scopes** and Jira read and search scopes. Your
Atlassian org admin must allow API-token access (or, for the connection, your
domain) for Atlassian's MCP server.

An `Env.secret` token is sent from the worker. To keep it on the server,
make a key connection to Atlassian's MCP server and name it instead. Save
base64 of `email:token` as a project secret first:

```bash
scarn connections add-key atlassian-key --url https://mcp.atlassian.com/v2/mcp \
  --header 'Authorization=Basic {credentials}' --field credentials=JIRA_BASIC
```

```typescript
auth: { type: "apiKey", connection: "atlassian-key" },
```

For GitHub, first check whether the project's
[GitHub App](#connect-the-github-app) covers the repo. If it does, you don't
need an import or a `GITHUB_TOKEN` secret: the App already keeps issues in
sync, and runs get [repo access](/scarn/guides/repo-access/) from it. Don't
save a personal token for either job. For a repo the App doesn't cover, save
a token as the [project secret](/scarn/guides/secrets/) `GITHUB_TOKEN` (a
fine-grained token with **Issues: read** on the repos, or a classic `repo`
token) and use `githubIssueImport`:

```typescript
import { Env } from "@scarn/sdk/steps";
import { githubIssueImport } from "@scarn/sdk/library/github";

export const importGitHub = githubIssueImport({
  key: "import-github",
  repos: ["acme/web"],
  auth: { type: "apiKey", token: Env.secret("GITHUB_TOKEN") },
});
```

To keep the token off workers, make a key connection to the issues MCP URL
and use `auth: { type: "apiKey", connection: "github-issues" }` instead:

```bash
scarn connections add-key github-issues \
  --url https://api.githubcopilot.com/mcp/x/issues/readonly \
  --header 'Authorization=Bearer {token}' --field token=GITHUB_TOKEN
```

Then push and enable the automation:

```bash
scarn pipelines push
scarn automations enable jira-import
```

|              |                                                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------- |
| Cadence      | Every 5 minutes by default (`schedule(step, { cron })` to change it)                                                 |
| First run    | Looks back 30 days (`firstSyncHorizonDays`)                                                                          |
| Later runs   | Issues updated since the newest one imported, with 5 minutes of overlap                                              |
| Labels       | Imported items carry `jira` or `github`; the source's own labels are in `fields.jiraLabels` or `fields.githubLabels` |
| Not imported | Jira comment counts and custom fields; GitHub pull requests, parent links, blocks and close reasons                  |

The integration's card under **Settings → Integrations** shows the import
schedule's last run, and **Pipelines & Automations** shows its failures and
last error. All options are in the
[SDK reference](/scarn/reference/sdk/#issue-import-libraries). To import from
another tracker, see [Import from any tracker](/scarn/how-to/import-from-any-tracker/).

## Choosing between them

|                                 | GitHub App                                | GitHub token                                                   | Bitbucket                              | Jira                                            |
| ------------------------------- | ----------------------------------------- | -------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------- |
| Repo host                       | GitHub                                    | GitHub                                                         | Bitbucket Cloud                        | Any                                             |
| Setup                           | Install a GitHub App (needs admin rights) | Paste a personal access token                                  | Paste an Atlassian email and API token | Enter base URL, project keys and a Jira API key |
| Sync                            | Automatic and instant, via webhooks       | **Sync now** with a saved or pasted key, or an import schedule | Manual                                 | **Sync now**, or an import schedule             |
| Status/issue-type on work items | No (open/closed only)                     | No (open/closed only)                                          | Kind and priority, no workflow status  | Yes                                             |

Nothing stops you connecting more than one to the same project — issues from any
land as work items and route through the same
[default automation](/scarn/guides/automations/).
