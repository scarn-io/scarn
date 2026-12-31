# Core

The domain library behind Scarn: work items, the Tasks agents run on them, pipelines, and the conversations between agents and people.

## Language

### Tasks and their context

**Task context**:
What a Task's agent is told about beyond its own instructions. It is held as references and fetched fresh for each run.
_Avoid_: step input, task input (those are the step's arguments)

**Context reference**:
A pointer from a Task to something it gets context from, made of a kind and an id. A Task on a work item always has that work item as one of them; a chat and a scheduled Task have none (see **Chat**, **Scheduled Task**).
_Avoid_: context link, subject id

**Context provider**:
The code that turns one kind of context reference into the summary, files and branch a run receives.

**Concurrency group**:
A limit on how many live Tasks can run at once and how many may wait behind them, stored as a row and declared by a step (its own limit), by a schedule (see **Schedule**) or by name (see **Named concurrency group**). It is scoped `per` work item (one instance per work item) or `per` project (one for the whole project); a schedule's own group is always per project. A Task joins every group declared by what started it (its step, the schedule that started it, or for a follow-up the Task it follows) when it has a value for the group's `per`, and starts only when all of them have room. A pipeline step's Task on a run with no work item uses its **Pipeline run** in place of the work item, so `per: "workItem"` means one instance per run and a step's default group never becomes unlimited. A Task holds its place from when it's let in until it ends, including while it waits for work or for a retry; it holds it while it waits for a person only in `turns` mode, since by default a hand-over ends the Task. Tasks beyond both limits are dropped. It limits only live Tasks: whether the work is done is decided by its work item closing, not by an earlier Task succeeding. See `docs/adr/0024-concurrency-groups-are-declared-rows.md`.
_Avoid_: lock, mutex, queue, singleton, claim

**Named concurrency group**:
A concurrency group defined once by key with `defineConcurrencyGroup` and referenced by the steps and schedule rules that share it, such as two steps that commit onto one branch, or a step and a schedule that call one rate-limited API. A step or schedule never restates its limit.
_Avoid_: shared limit, global group

**Membership**:
That a Task is in one instance of a concurrency group: the group and the Task's `per` value (its work item, or none for a per-project group). A Task's memberships are stored when it's created and never change; retries, continuations and promotions reuse them.

**Grant request**:
A Task's agent asking a person for more grants during the Task: step grants, or the **Repo grant**. The Task waits for a person as for any hand-over, and the person approves all of the requested grants, some or none. Its outcome is `approved` (all or some), `denied`, `unanswered` (the person replied without deciding) or `withdrawn` (the Task was cancelled). Approved grants are added to that Task's grants for the rest of the Task, never to the step. A chat may ask only for the repo grant: its turn ends with the request pending, and approving it starts a follow-up Task that holds the grant. Approving the repo grant needs `code:write`. User-facing copy says "access": "The agent is asking for more access". See `docs/adr/0019-tasks-gain-grants-by-approval.md` and `docs/adr/0031-repo-write-is-a-task-grant.md`.
_Avoid_: permission request (a permission is the user's, see **Project permission**), escalation

**Repo grant**:
The Task grant that lets its runs write to the project's repo (`{ resource: "repo", action: "write", scope: "self" }`). A Task without it reads only; reading needs no grant. A Task holds it from creation when its step uses `Repo.readWrite`, or when it's a chat with git credentials started by someone with `code:write`; otherwise it gains it only by a person approving a grant request. Follow-ups keep it. Only a worker whose owner has `code:write` can claim a run whose Task holds it. See `docs/adr/0031-repo-write-is-a-task-grant.md`.
_Avoid_: push permission (a permission is a role's), write access (ambiguous)

**Credential source**:
Where a run's git credential comes from: `host` (the worker machine's own git credentials), `project` (a short-lived token from the project's GitHub App, as much as the Task holds) or, later, `user`. The worker setting `SCARN_GIT_CREDENTIAL_SOURCE` picks it; `auto` uses `project` when the project's App covers the run's repo and `host` otherwise. See `packages/worker/docs/adr/0001-container-git-credentials-relay.md`.
_Avoid_: credential (alone; that's a user's integration secret), token source

**Code host**:
How a project reaches its code and its host's events: `github-app` (the project's GitHub App, for code and events) or `machine-git` (each machine's own git login, and no GitHub events). It's a project setting that picks the credential source for every run and gates project features that need the App, such as automations on GitHub events. A repo GitHub can't host is always `machine-git`. Proposed in `docs/adr/0033-code-host-is-a-project-setting.md`; until it's built, the worker setting above decides.
_Avoid_: credential source (that's what the code host picks for a run), git mode, repo provider

**Requested grant** / **approved grant**:
The grants a grant request asks for, and the subset of them a person approved.
_Avoid_: pending grant, candidate grant (those are about a managed connection's **Grant**)

**Task page**:
The one page every Task opens on in the Runs tab (`runs/tasks/<id>`): a chat, a Task on a work item, a scheduled Task and a pipeline step's Task alike. Its transcript (or, for a Task with none, its logs) fills the height, with the reply box always pinned under it, since a conversation never ends. A sidebar holds the back link to Runs, the Transcript / Logs switch, retry, a chat's actions, the Task's properties and its access; on narrow screens a summary bar opens it as a drawer. It has no run header. The old `runs/chats/<id>` and `conversations/<id>` links redirect to it.
_Avoid_: Task view, chat view, conversation view (one page now serves all three)

**Turn**:
The agent's work from a person's message up to its next hand-over. A Task has one turn by default; only a step that declares `turns` has more. See `docs/adr/0022-conversations-never-end.md`.

**Attempt**:
One try at a turn; a retry is the next attempt of the same turn. A run is "attempt _n_ of turn _m_". This is a Task run's attempt, which the UI calls a **Try**; a person re-running a whole pipeline run starts a **Run attempt**, and a loop returning to a step is another **Pass**.
_Avoid_: run number, continuation (a later turn is a turn, not a continuation)

### Environments

**Environment**:
The runtime and variables a Task run uses. A step can name a shared environment or define one inline; omitted settings use their defaults. It has no branch (see **Base branch**).
It is the machine; access is the step's: the step's `repo` and `connectors` decide what it may read, write and call, and the worker decides how the run is isolated. See `docs/adr/0038-environments-are-machines.md`.
_Avoid_: instance, profile, sandbox

**Named environment**:
An environment stored in Scarn under a name and defined in code with `defineEnvironment`, so steps using it pick up pushed changes without being published again.
_Avoid_: environment profile, preset

**Environment version**:
One pushed copy of a named environment. A run uses the latest version when it's claimed; a continuation keeps the version its Task already used.
_Avoid_: revision, snapshot

**Environment handle**:
What `defineEnvironment` returns. A step can use it in place of the name.
_Avoid_: environment ref (that's the stored `named | inline | null` value)

**Inline environment**:
An environment defined directly on a step rather than shared by name.
_Avoid_: anonymous environment, embedded profile

**Repo default**:
The environment used when a step names or defines none, or a Task has no step: the repo's devcontainer if present, otherwise managed `bun1`, with the usual branch choice and no added variables. Not to be confused with a step's missing `repo`, which today means `readWrite` and is proposed to mean no checkout (`docs/adr/0032-steps-declare-repo-and-mcp-handles.md`).
_Avoid_: default profile, host default

**Environment input**:
A non-secret string value a named environment declares with `inputs` and its variables read as `{{inputs.NAME}}`, such as the URL of the app under test. Each input is a string-like field (a string with its formats and checks, or a string enum or literal) and may be optional or have a default. Inline environments have none; they read the step's input directly. See `docs/adr/0039-pipelines-choose-environments-environments-take-inputs.md`.
_Avoid_: environment parameter, environment argument, step input (that's the step's)

**Environment binding**:
The values a step or a pipeline node gives a named environment's inputs, written `env.with(…)`. Each value is a literal or an `{{input.…}}` template over the step's input. A node that overrides the environment brings its own binding, which replaces the step's.
_Avoid_: environment config, input mapping

**Environment override**:
A named environment chosen in place of a step's own (named or inline) or the repo default, by a pipeline node for that visit or by a person for one Task. The Task's wins over the node's, and the node's over the step's. See `docs/adr/0011-choosing-environments-at-start.md` and `docs/adr/0039-pipelines-choose-environments-environments-take-inputs.md`.
_Avoid_: environment swap

**Environment selection**:
What a person chooses about a new Task's environment: today only an **Environment override**. It used to also add extra connectors, which were removed; a step mounts a connector from `@scarn/sdk/connectors` in its `connectors` instead.

**Runtime**:
Where a Task run executes: a repo devcontainer, a managed runtime, an OCI image or the worker's host. Every runtime runs against a fresh clone of the repo.
_Avoid_: execution mode

**Image runtime**:
A runtime that is an OCI image, written `Runtime.image(ref)` and stored as `{ kind: "image", ref }`. The worker runs it like a managed runtime, from a generated devcontainer config, and uses the image as built: no setup commands, its default user, and a POSIX `sh` required. Private registries use the worker machine's own `docker login`. Code steps can't use it yet. See `docs/adr/0038-environments-are-machines.md`.
_Avoid_: container runtime, custom image, sandbox

**Project secret**:
A named value saved in a project's settings that an environment refers to by name. A worker's own `.scarn/.env` value for that name wins. Otherwise Scarn sends its saved value to the worker only when the secret is a **Sendable secret**, the step references it and the claiming user holds `secret-values:read`; a **Key connection** can use any project secret through the relay, sendable or not. Proposed in `docs/adr/0034-secret-values-reach-workers-only-when-sendable.md`.
_Avoid_: token, credential (credential means a user's integration secret)

**Sendable secret**:
A **Project secret** marked "Can be sent to workers" (`sendToWorkers`). Secrets start unmarked, shown as "Relay only"; changing the mark needs `secrets:write`. Proposed in `docs/adr/0034-secret-values-reach-workers-only-when-sendable.md`.
_Avoid_: shared secret, exposed secret, deliverable

**Secret delivery**:
One **Sendable secret**'s value sent to one worker for one run, recorded in the delivery record (`app.secret_deliveries`: secret, run, user, machine, time). A value the worker reads from its own `.scarn/.env` is not a delivery. Proposed in `docs/adr/0034-secret-values-reach-workers-only-when-sendable.md`.
_Avoid_: reveal (that's the server-side read), secret fetch

**Connector**:
Anything a step can reach, defined with `defineConnector`: a catalog connector (`@scarn/sdk/connectors`, such as `datadog` or `jira`) or a **Project connector**. It holds its id, label, **Sign-in methods** (under `auth`), **Connector options** and, when it has one, its **Backend**, health checks and tool catalog. A step mounts the connector itself in `connectors`; a code step calls it as `context.connectors.<key>`. A connector without a backend can't be mounted, but still gets connected the same way, and library code uses its connection. It's the unit of tool access: a step gets tools only through the connectors it mounts and Scarn's own work-item tools. Proposed in `docs/adr/0041-connectors-replace-define-mcp.md`; see also `docs/adr/0035-connections-sign-in-and-lending.md`. Environments no longer turn connectors on by id; a stored environment that did reads without them and logs a warning naming the import that replaces them. A catalog connector may also declare the events its integration delivers (`events`), so automations name them from the connector (`githubApp.events.issues` is `"integrations.github.issues"`); project connectors can't declare events in v1. GitHub has two catalog connectors: **GitHub App** (`github-app`), REST operations and webhook events signed in by the project's `github_app` integration through a **Derived connection**, and **GitHub MCP** (`github-mcp`, formerly `github`), GitHub's MCP server signed in by a user. Proposed in `docs/adr/0043-github-app-and-mcp-connectors.md`.
_Avoid_: MCP handle, MCP server (MCP is the protocol underneath, not the name), integration (that's a project's link to an outside service, such as an issue tracker or Slack), MCP connector, preset (that's core's server-only half of a service)

**Backend**:
What serves a connector, set in its `backend` field: a remote, local or ref MCP server (`Mcp.remote`, `Mcp.local`, `Mcp.ref`), or an HTTP API the relay serves as MCP (`Http.api`). Values it reads from the environment are written inline with `Env.*`. Proposed in `docs/adr/0041-connectors-replace-define-mcp.md`.
_Avoid_: server (for the HTTP kind), source

**Project connector**:
A connector a project's builder files define, pushed with its pipelines and stored per project. A person with `settings:write` connects it; a push that changes its URL, `auth` headers, fields or OAuth settings moves its connection to `reconnect_required` until they approve again. One that no pushed file contains any more is kept as "No longer in code". Its id can't be a catalog connector's. Proposed in `docs/adr/0041-connectors-replace-define-mcp.md`.
_Avoid_: custom connector (that's a database-only custom connection), user connector

**Connector option**:
A setting a connector declares with a fixed list of choices and a default, such as Datadog's site, that picks its server URL (`https://mcp.{site}/v1/mcp`). A connection stores the choice it made; changing it replaces the credential like switching method. Options never change the tool catalog. Proposed in `docs/adr/0035-connections-sign-in-and-lending.md`.
_Avoid_: region, variant, connector setting

**Tool allowlist**:
The tools a step may call on one connector, set with `.allow(...)`. Calls to any other tool are refused. A connector without one exposes every tool. Proposed in `docs/adr/0032-steps-declare-repo-and-mcp-handles.md`.
_Avoid_: tool filter, permissions (those are a project's), scopes (those are OAuth's)

**Connector catalog**:
The connectors Scarn ships in code, in `@scarn/sdk/connectors` (`listConnectors()`), shared by the SDK, the API, the CLI, the worker and the web app. It holds every service, with or without a backend. It isn't the whole list a project sees: a project may add its own (**Project connector**), whose ids can't be a catalog id. See `docs/adr/0041-connectors-replace-define-mcp.md`, `docs/adr/0032-steps-declare-repo-and-mcp-handles.md` and `docs/adr/0035-connections-sign-in-and-lending.md`.
_Avoid_: marketplace, registry, MCP catalog

**Extra connector** (retired):
A catalog connector once added to one Task on top of its environment's. Removed: mount the connector (`import { datadog } from "@scarn/sdk/connectors"`) in the step's `connectors`, or connect it to the project. A Task stored with some runs without them and logs a warning.
_Avoid_: ad-hoc connector

**Startup gate**:
The check before a run's first prompt that every step MCP server (a mounted connector is one) reports `connected`. Any other status stops the run.
_Avoid_: health check (that's a step's own declared check)

### Managed connections

**Managed connection**:
A project's link to a hosted MCP server that a project admin authorized through OAuth, such as Notion. Scarn keeps its grant on its own servers and never hands a token to a route, a worker or an agent. A project has at most one per provider. See `docs/adr/0013-managed-mcp-connections.md`.
_Avoid_: project secret, OAuth secret, secret kind (a managed connection isn't a project secret: it has no name, no value anyone can read and isn't delivered to runs), integration (that's a project's link to an issue tracker or a chat workspace), connector (that's a catalog entry for a service)

**Derived connection**:
A project's connection to a connector that Scarn works out from something else instead of storing. The only one is the **GitHub App** connector (`github-app`): a project is connected to it exactly when it has an active `github_app` integration. No `managed_mcp_connections` row is written, so there's nothing to backfill or sync; uninstalling the App disconnects it, and it can't be disconnected on its own. Proposed in `docs/adr/0043-github-app-and-mcp-connectors.md`.
_Avoid_: system connection, implicit connection, app connection row

**Sign-in method**:
How a managed connection authenticates to its server: `oauth` (a grant) or `apiKey` (a **Key connection**). A connector lists the methods it accepts under `auth`, keyed by its own method ids, possibly several `apiKey` ones (Datadog's access token, or its API and application key pair); a connection uses exactly one. A connector that needs no sign-in omits `auth`. A third type, `githubApp` (`Auth.githubApp()`), has no fields: the project's `github_app` integration signs in, through a **Derived connection**. It's allowed only alone, on a catalog connector whose backend is `Http.api` on `https://api.github.com`. Proposed in `docs/adr/0035-connections-sign-in-and-lending.md`, amended by `docs/adr/0041-connectors-replace-define-mcp.md` and `docs/adr/0043-github-app-and-mcp-connectors.md`.
_Avoid_: auth type, credential type

**Key connection**:
A managed connection whose sign-in method is `apiKey`. Each of its fields points at a project secret or a lent user secret, never holds a value, and the relay adds them to each call as the service's headers.
_Avoid_: API key connection (in prose: say key connection), secret connection

**Account connection**:
A managed connection owned by a user rather than a project, made under their account settings. It's used only by projects it's lent to.
_Avoid_: personal connection, user connection (that's a later per-user choice at run time)

**Lending**:
A user letting a project's connection use their account connection or user secret. The project never sees the credential; the lender can take it back, and it ends when they leave the project. Lending, taking back and replacing each move the connection's generation.
_Avoid_: sharing, delegation (that's acting on someone's behalf at run time), borrowing

**Machine key**:
A worker's own value for every field of one `apiKey` method (each field's `env`, set in its `.scarn/.env`), used instead of the project connection: the worker calls the server directly instead of through the relay. The first matching method in `auth` order wins. The machine reports which machine keys it can serve, never the values. The code still calls it a machine override. Proposed in `docs/adr/0041-connectors-replace-define-mcp.md`.
_Avoid_: machine override (in user-facing text), local connection, worker credential

**Grant**:
The tokens, identity and granted scopes a provider issued to a managed connection, stored encrypted. The connection's active grant is the one it uses; it is replaced only when someone confirms a candidate grant, and deleted on disconnect.
_Avoid_: token, credential (credential means a user's integration secret), authorization

**Candidate grant**:
A grant that came back from the provider but hasn't been confirmed yet. Every one needs a person with `secrets:write` to confirm it after seeing the provider account, workspace and scopes, even on the first connect. During a reconnect the active grant keeps serving until it's confirmed. It expires 10 minutes after the callback.
_Avoid_: pending grant, new grant, draft

**Authorization attempt**:
One trip through the provider's OAuth consent, from the moment a person clicks connect or reconnect to the callback. It is bound to that person's browser session, the project, the connection and its generation, is single use and expires after 10 minutes. A successful one produces a candidate grant.
_Avoid_: OAuth session, flow, login, state (that's only its `state` parameter)

**Generation**:
A counter on a managed connection that goes up whenever the grant it serves changes: when a confirmed candidate replaces an active grant, and on disconnect. Anything bound to an older generation is stale.
_Avoid_: version (that's the row's compare-and-set counter), revision, epoch

**Credential version**:
A counter on a grant that goes up each time a refresh stores new tokens. It is part of the encryption's associated data, so ciphertext from before a refresh can't be written back or decrypted as the current tokens. Refreshing bumps the credential version and never changes the connection's generation: the connection still serves the same grant.
_Avoid_: generation (that changes only when the served grant is replaced or deleted), token version, key version

**Refresh claim**:
A mark on a grant, written to Postgres before Scarn sends the refresh token to the provider, saying one refresh is in flight. Only the holder of the claim may store the refreshed tokens; anyone else asking for a token while it's fresh is told to retry. A claim older than 30 seconds is presumed lost and moves the connection to `reconnect_required`, because the old refresh token may already have been used and is never sent again.
_Avoid_: lock, lease, mutex, refresh in progress

**Client metadata document**:
The JSON document Scarn's API serves to describe itself as an OAuth client. Its own URL is Scarn's `client_id`, so there's no registration with the provider and no client secret. There is one per environment.
_Avoid_: client registration, DCR (that's the fallback it replaces), CIMD (in prose)

**Connection auth**:
The `auth: { connection }` on a step's `ref` or `remote` MCP server entry, such as `auth: { connection: "notion" }`. It says the server is authenticated by the project's managed connection for that provider, in place of any headers or OAuth the definition has. It's the only way an execution may use a grant: nothing is attached because a URL happens to match, and nothing else carries it. The server itself stays an ordinary MCP server defined where it already is.
_Avoid_: managed server (the server is ordinary; only its auth is managed), connector (that's a catalog entry for a service), binding, OAuth override

**Managed launch**:
A run's registration of the managed connections its step references, made by the worker with its claim token before the agent starts. It pins each connection's generation and grant; a relayed call or a seal is valid only while the connection is still serving that generation and grant. Re-registering under the same claim rotates its relay capabilities.
_Avoid_: session, lease (that's the run's claim), launch token

**App-served launch**:
A **Managed launch** entry for a connector whose sign-in method is `githubApp`, served by the project's GitHub App instead of a connection. It pins no connection, generation or grant; registering it needs only an active `github_app` integration on the project. Each call finds the integration whose scope covers the call's `{owner}/{repo}` (or fails with `GITHUB_APP_REPO_NOT_COVERED`) and sends an installation token the relay mints narrowed to that repo and the operation's one permission. The **Authority fence** skips it, so an uninstall mid-run fails the next call, not the seal. Proposed in `docs/adr/0043-github-app-and-mcp-connectors.md`.
_Avoid_: App launch, installation launch, bot launch

**Relay capability**:
The per-launch, per-connection bearer that lets the agent's MCP client reach Scarn's relay. Scarn stores only its digest. It can do nothing but relay that launch's calls to that connection, and stops working once the run stops `running`, its lease lapses, the launch closes or the connection's authority moves. The agent can read and copy it; that's accepted.
_Avoid_: token (it's not a provider token, and not the claim token), session

**Managed operation**:
One relayed call, recorded as a leased row from admission until the call ends. Its deadline is the call's limit plus 5 seconds of grace. A run can't seal while one is open, and one still present past its deadline is unknown and fails the run.
_Avoid_: request, call log, in-flight call

**Authority fence**:
The check at a run's seal (completion or yield), inside the transaction that locks the run, that every connection its launch pinned is still serving the same generation and grant, with no refresh claim on the grant and no open or unknown managed operation. If authority was lost first, the run fails with `ManagedConnectionAuthorityLost` and none of its work-item changes are applied; a seal that committed first is final. An **App-served launch** pins no authority, so only its managed operations count.
_Avoid_: authority check, preflight, lifecycle check

### MCP tool steps

**MCP tool step**:
A step of kind `mcp_tool` that calls one tool on one MCP server, with no LLM. The worker runs it like a `code` step, calling the tool directly rather than through OpenCode. It's pure data (server, tool, args template, schemas) with no source file, so it can be defined anywhere, including a package. See `docs/adr/0014-mcp-tool-steps.md`.
_Avoid_: tool call step, MCP step, direct call, agentless agent step

**Tool catalog**:
A server's tool names plus their input and output schemas, generated by `scarn mcp pull` as `<server>Tools`. It has no server: how to connect stays in the user's own `defineConnector`, and one catalog can be bound to several connectors.
_Avoid_: tool manifest, server bindings, generated MCP (it holds no connection config)

**Tool reference**:
One catalog entry bound to a connector through its `tools`, such as `notion.tools.search`. Its `.step()` makes an MCP tool step.
_Avoid_: tool handle, bound tool, tool binding

**Tool lock**:
The raw `tools/list` snapshot a pull saves as `<server>.lock.json`, with a content hash. The tool catalog is generated from it, and `scarn mcp pull --check` compares it with a live listing.
_Avoid_: lockfile (that's the package manager's), tool cache (that's the API's in-memory listing)

**Tool call spec**:
The stored form of an MCP tool step's call: `{ server, tool, argsTemplate, toolSchemas }`. It's copied from the step definition onto its Task.
_Avoid_: tool config, call definition

**Args template**:
The JSON an MCP tool step compiles its `args` to, with `{{input.…}}` and `{{env.…}}` tokens. A value that is exactly one token becomes the raw typed value at run time; tokens inside a longer string are interpolated as text. Only input and the step's non-secret env can be templated.
_Avoid_: prompt (that's an agent step's), args mapping, tool input

**MCP content result**:
The built-in result of an MCP tool step whose tool has no output schema: `{ content, structuredContent }`, the tool's raw content blocks plus its structured content, or null.
_Avoid_: raw result, text result, tool output (that's a tool's declared output schema)

**MCP bridge**:
The per-run HTTP server the worker opens for a `code` step that mounts `connectors`, so the step's `fn` can call tools on those servers through `context.connectors`. It listens on `host.docker.internal:<port>` behind a per-run bearer token, accepts calls only for the step's own servers, and makes each call with the worker's own MCP client, so server secrets never enter the container. It's not the managed MCP relay: the relay is Scarn's API route that forwards calls to a managed connection's provider using a relay capability; the bridge lives on the worker, and a bridged call to a managed server still goes on through the relay. See `docs/adr/0016-mcp-calls-from-code-steps.md`.
_Avoid_: relay, MCP relay, MCP proxy, MCP gateway

### Branches

**Base branch**:
The branch a run starts from. First match wins: the same Task's continued branch, the step's `baseBranch` when set, the previous step's work branch, the worker's `SCARN_BASE_WORK_BRANCH`, the project's `baseWorkBranch`, then the remote's default branch. Environments and workers don't choose it.
_Avoid_: source branch, environment branch

**Work branch**:
The branch a readWrite run commits to: a new `scarn/<key>-<id>` branch, or the base branch itself with `WorkBranch.base()`.
_Avoid_: feature branch, output branch

### Artifacts

**Artifact bundle**:
A folder of static files a Task run submitted as one artifact, such as an HTML bug report with its screenshots and videos, or a built prototype. Each file in it is still an ordinary artifact, stored, metered and expired like any other; the bundle records their shared root and its entry page. It can be opened only once every file has uploaded, and it is private until it is shared. Bundles hold static content only: no backends or dev servers.
_Avoid_: site, app, archive, zip, folder artifact

**Bundle field**:
A declared result field that a bundle fills, written as `z.artifact.bundle({ entry, share })` in a step's result schema. The bundle's root is written into the findings at that field, the field can be required, and markers can point at it. Only a bundle field can be shared automatically, when it says `share: true`. See `docs/adr/0020-auto-share-on-declared-bundle-field.md`.
_Avoid_: bundle artifact (say bundle field or undeclared bundle), share flag (sharing is a field's policy, not a request's)

**Undeclared bundle**:
A bundle submitted with a name and no field, the same way undeclared files are. Any Task can submit one, including a chat or a prompt Task. It is never shared automatically: it stays private until a person shares it.
_Avoid_: extra bundle, ad hoc bundle, unnamed bundle

**Entry page**:
The `.html` file inside a bundle that opens when someone follows its link. It defaults to `index.html`; a bundle field declares its own.
_Avoid_: index (it needn't be `index.html`), landing page, main file

**Share link**:
The URL on the content origin that lets anyone holding it view one bundle without a Scarn account. It is made by a person with project write permission or by a bundle field's `share: true`, never by an agent. Its token is `<shareId>.<mac>`, so Scarn can show it again at any time; revoking it stops it working at once, and it still expires with the bundle's files. See `docs/adr/0019-artifact-content-origin.md`.
_Avoid_: public link (public means a public project), share token (that's only the path segment), permalink

**Content origin**:
The separate site that serves bundles: `/s/<token>/…` for share links and `/p/<previewToken>/…` for previews in the app. It is a different registrable domain from the app and API and outside the auth-cookie domain, so the browser never sends it Scarn's session cookie. Without one configured, bundles still upload and download but can't be previewed or shared. See `docs/adr/0019-artifact-content-origin.md`.
_Avoid_: CDN, artifact domain, user-content domain (in prose), bucket (bytes are streamed through the API, never from presigned URLs)

### Projects

**Project permission**:
A `<resource>:<action>` string that a check asks for on a project. Every resource has exactly two actions, `read` and `write`; there is no `create`, `update` or `delete`. A finer permission is added only when a role needs it. Roles and public projects grant explicit lists, so a new permission reaches only admins until someone adds it to another list. `secret-values:read` is the permission to receive secret values on a worker (a **Secret delivery**); the `write` role and `admin` have it. See `docs/adr/0017-project-permissions-read-write.md`.
_Avoid_: scope (that's a step grant's), grant (that's a step's or a managed connection's)

**Public project permissions**:
The four reads anyone gets on a public project, member or not: `work-items:read`, `comments:read`, `work-item-platform-comment:read` and `executions:read` (`PUBLIC_PROJECT_PERMISSIONS`). Nothing else falls back. See `docs/adr/0017-project-permissions-read-write.md`.
_Avoid_: public read, anonymous access

**`code:write`**:
The project permission to hold or approve a **Repo grant**, and to claim a run whose Task holds one: "may get code written to the repo". The `write` role and `admin` have it. Starting a `readWrite` step needs it; a chat started without it starts read-only. See `docs/adr/0031-repo-write-is-a-task-grant.md`.
_Avoid_: push permission

**Project role**:
The name a membership or invite stores (`read`, `write` or `admin`); its project permissions are resolved from it at read time. Each role is an explicit list: `read` names its reads (every resource's `:read` except `secret-values:read`); `write` adds `work-items:write`, `comments:write`, `executions:write`, `work-item-platform-comment:write`, `code:write` and `secret-values:read`; `admin` grants every permission in the vocabulary. A step's grants only narrow what the claiming user's role allows.
_Avoid_: access level, permission set

**Step feature**:
What a step declares it will do with work items, such as `Features.workItems.update({ scope: "project", keyPrefix: "acme:" })`; stored as the step's grants. A feature never adds a power: a step's work-item call is allowed only when the claiming user has the project permission, checked on every call, and the step declares a matching feature. Removing a member's role stops their worker's writes on its next call. A Task starts with its step's grants; they can grow during the Task only by a person approving a grant request, and the growth stays on that Task. See `docs/adr/0018-user-built-issue-import.md` and `docs/adr/0019-tasks-gain-grants-by-approval.md`.
_Avoid_: permission (that's the user's), sync grant, import grant

**Store namespace**:
A named group of **Store entries** in one project, such as `closed-digest`: 1–100 characters of `[a-z0-9._:-]`. It is the unit a code step's store grant names (`Features.store.read({ namespace })` or `Features.store.write({ namespace })`), and every call also needs the claiming user's `store:read` or `store:write`. Every namespace belongs to a project; there are no per-user namespaces. See `docs/adr/0036-project-store.md`.
_Avoid_: bucket, table, collection, scope (that's a step grant's)

**Store entry**:
One `(project, namespace, key) → JSON value` in a project's store, with a `version` that increases on every write, who last wrote it and an optional expiry. Scarn never reads the value's structure. A write is an explicit `ctx.store` call (or an API or CLI call) that commits immediately; it is never signalled through a step's return value and never rolled back with the run's outcome. `ifVersion` makes a write conditional, and `apply` writes several entries all or nothing. Not for secrets. See `docs/adr/0036-project-store.md`.
_Avoid_: record, row, document, state (in prose), checkpoint, cursor (a **Source cursor** is derived, never stored)

**Project file**:
One `(project, path) → bytes` in a project's Files, such as `/reports/weekly/latest.html`, kept until someone deletes it. It has a stable id that survives moves and renames, a `revision` that increases on every write, its last modified time (`updatedAt`, changed by writes, not moves) and who last wrote it. Folders come from paths: there are no empty folders, and `/runs` is reserved. A code step's grant names a folder prefix (`Features.files.read({ path })`, `Features.files.write({ path, overwrite? })`, `Features.files.delete({ path })`), and every call also needs the claiming user's `files:read` or `files:write`. A write commits immediately and is never rolled back with the run's outcome; `ifRevision` makes it conditional. A write replaces the file: there are no versions. Not for secrets. The **Store** holds small JSON values; Files holds documents and binary files. See `docs/adr/0037-project-files.md`.
_Avoid_: artifact (that's a run's output), document, blob, attachment, upload (that's how bytes arrive)

**Run output**:
A Task run's artifact as shown in Files under `/runs/<pipeline name>/<run>/<step key>/…`, or `/runs/Other/<task name>/<run>/…` for Tasks outside a pipeline run. It is a read-only view: the artifact keeps its own keys, bundle and 30-day expiry, and `/runs` folder names are display names, not stored paths. Every step may read its own pipeline run's outputs without a grant. See `docs/adr/0037-project-files.md`.
_Avoid_: project file (that's kept until deleted), run file, output file

### Machines

**Machine**:
One install of the CLI for one user, identified by the random `machineId` the CLI writes once to `~/.scarn/config.jsonc`. The server records it by `(user_id, machine_id)` with a name (the hostname by default), the CLI version and the names of the AI providers it can use, never their credentials. It is not a worker process: restarting the worker, or running it for several projects, is still one machine. The server records machines but never drives them; only the local CLI starts or stops the worker. See `docs/adr/0028-machine-presence.md`.
_Avoid_: worker (that's the background process on a machine), runner, agent, device, host (in prose)

**Presence**:
Whether a project has a machine able to pick up its work: `online`, `offline` or `unknown`. `online` means a machine holds a socket in the project's work-signal Durable Object; it is read from the DO, never from a database heartbeat. `unknown` means Scarn can't tell: push isn't configured, the org is over its push-session meter, the DO read failed, or a machine polled the project recently without a socket. Only a confirmed `offline` blocks or warns; `unknown` behaves as if a machine might be there. Any member's machine counts for the project, but only the viewer's own machines are named. See `docs/adr/0028-machine-presence.md`.
_Avoid_: status, heartbeat, last seen, connected (that's one socket's)

### Work items

**Work item**:
A durable objective that Tasks and pipelines can work on. A GitHub integration event starts a step or pipeline without creating a work item; a step may create one if the event deserves tracking. Existing GitHub issue mirroring separately continues to create synced work items. See `docs/adr/0028-integration-events-run-automations.md`.
_Avoid_: event, delivery (an incoming event is not itself an objective)

**Label**:
A short name put on a work item to sort it, such as `bug` or `wayfinder:research`. Any work item can carry several. A synced work item's labels mirror its GitHub or Jira labels and belong to that tracker: they can't be changed in Scarn. Only a work item created in Scarn has labels that people and agents can add or remove.
_Avoid_: tag, category

**Ready**:
A work item that is open and has no open blockers. A work item becomes ready when it is created with no blockers, when its last open blocker closes, or when it is reopened with none.
_Avoid_: unblocked (that's only one way to become ready), available

**Needs a person**:
An open work item whose next move is a person's: its latest Task is waiting for a person, failed or was cancelled, or it is ready and has never had a Task.
_Avoid_: stuck, idle, unrouted

**Work item link**:
A link in a work item's description to another work item's page in the same project. It shows that work item's current status and title instead of the link's own text. It's how one work item refers to another, whether the other was created in Scarn or synced.
_Avoid_: reference, mention, short id, `#N` (for a work item created in Scarn)

**Source**:
Where a project's imported work items come from, named by a platform and a key prefix, such as `{ platform: "jira", keyPrefix: "ABC-" }` or `{ platform: "custom", keyPrefix: "acme:" }`. Every work item whose `platformKey` starts with the prefix on that platform belongs to it. An import step writes one or more sources, and its `update` feature's `keyPrefix` keeps it inside them. See `docs/adr/0018-user-built-issue-import.md`.
_Avoid_: integration (that's a project's issue-tracker integration), connection (that's a managed connection), feed

**Source cursor**:
The newest `sourceUpdatedAt` among a project's work items in one source, or null when it has none, returned by `workItems.latestSourceUpdate`. It is derived from what was saved, never stored, and is in the source's clock, so an import asks the source for what changed since it, minus a small overlap. It is a safe resume point only when the import reads in ascending update order and saves page by page.
_Avoid_: checkpoint (that's a stored cursor, not built yet), previousScheduledFor (that's Scarn's clock, per schedule), last sync, since

### Automations

**Automation**:
A named set of rules with a scope. A work-item automation is attached to one work item and reacts to what happens to it and its child work items. A project automation reacts to what happens to any top-level work item in its project, and can also start steps or pipelines on a schedule or from an integration event; child work items are left to their parent's automations. It is on from the moment it is pushed until someone disables it. Either kind reacts by starting steps or pipelines, or by attaching other automations. Unlike a pipeline, it has no graph and no run: it keeps reacting for as long as it is attached, until its work item closes.
_Avoid_: playbook, policy, workflow, child assignment, default pipeline assignment (that's now a project automation)

**Event**:
Something that happened, which an automation's rules react to, named as a subject and an action: a child work item became ready or closed, a work item was created, became ready or had a label added, the automation itself was attached, a project automation's schedule came due (`schedule`), or an integration event arrived.
_Avoid_: trigger, hook

**Integration event**:
An automation event from an outside service, named `integrations.<provider>.<event>`. GitHub event names mirror GitHub's own names, such as `integrations.github.workflow_run`; rules see the provider's payload unchanged with a small provider envelope, and filter it with routes. It has no work item and can start a step or pipeline, or skip, but cannot attach an automation. Every matching rule fires, Slack mentions included: `integrations.slack.mention` gives rules `event.slack` (`teamId`, `eventId`, `channelId`, `userId`, `ts`, `threadTs`, `text`) and the raw `event.payload`, and nothing is posted to Slack on a run's behalf. See `docs/adr/0028-integration-events-run-automations.md` and `docs/adr/0042-slack-mentions-are-integration-events.md`.
_Avoid_: webhook (that's the transport), inbound event (that's the durable receipt), trigger

**Rule**:
One part of an automation: an event and what to start for it, optionally chosen by routes that check the event's properties, including work-item labels when there is a work item. Every rule whose event happens fires, and within a rule the first matching route runs. An integration event rule may limit its open runs and Tasks with `concurrency`, whose optional `key` (a string, ref or `concat(...)`, like a conversation key) splits the limit per resolved value, such as one run per Slack thread; without `key` the limit covers the whole rule.
_Avoid_: trigger (that's only the event half), handler

**Rule key**:
The required name of a rule, unique within its automation, such as `poll-acme`. Every rule has one, whatever its event. A schedule is found by its automation and rule key.
_Avoid_: rule id, rule name, index

**Schedule**:
A `schedule` rule in a project automation: a cron, a timezone (default `UTC`) and a concurrency limit, which starts one step or one pipeline on that cron. It can route to a `step`, a `pipeline` (with no `.on(...)`: the run has no work item, and the rule binds its **Pipeline input**) or `skip`, never attach, which needs a work item. For a step, the limit is the scheduled Task's concurrency group; for a pipeline, it limits whole runs: past `max` open runs, a new run is held unstarted until one ends, and past `waiting` held runs the tick is skipped. Publishing mirrors it into a schedule row keyed by automation and rule key; removing the rule removes the row, and publishing the key again makes a new schedule. See `docs/adr/0015-scheduled-task-is-a-task-without-work-item.md` and `docs/adr/0026-pipeline-runs-without-work-items.md`.
_Avoid_: cron job, scheduled automation (the automation isn't scheduled, one rule is), trigger, timer

**Scheduled Task**:
A Task a schedule started. It has no work item and no conversation: it belongs to its schedule (`started_by_schedule_id`) and records the cron time it is for. Having no work item, it gets no activity lines, no blockers, no summary comment and only project-scoped grants. A schedule's history is its scheduled Tasks. See `docs/adr/0015-scheduled-task-is-a-task-without-work-item.md`.
_Avoid_: scheduled run (a Task has runs; this is the Task), cron run, job, schedule execution

**scheduledFor**:
The cron time a scheduled Task is for (`event.schedule.scheduledFor`, `tasks.scheduled_for`). When missed times collapse it's the latest due time; for Run now it's the moment someone pressed it. It is not when the tick happened.
_Avoid_: fired at, run at, tick time

**previousScheduledFor**:
The `scheduledFor` of the schedule's most recent succeeded Task, or null before the first success. It only moves on success, so a failed or skipped run widens the next run's window rather than losing items.
_Avoid_: last run, cursor, since

**Tick**:
One pass, once a minute, that claims due schedules, collapses any missed times into one run and starts a scheduled Task for each, or records a skip. A broken schedule is retried once per cron time, not every tick.
_Avoid_: poll, sweep, cron (that's the rule's expression)

**Run now**:
A person starting a schedule's step immediately, through the same path and concurrency check as the tick, with `scheduledFor` set to now. It works while the automation is disabled and doesn't move the next run.
_Avoid_: trigger, manual tick, test run

**Skip**:
A tick that came due but started nothing because the schedule's concurrency group was full (for a pipeline target: because `max` runs were open and `waiting` runs already held). It is recorded in the schedule summary, not as an error. A Run now that would be dropped is refused instead.
_Avoid_: drop (that's the concurrency group's answer; a skip is how the tick records it), miss (a missed time is one the tick never saw, and collapses)

**Schedule summary**:
What is shown for a schedule in the automations list and `scarn automations`: cron, timezone, next run, last fired, last Task status, failure streak, last skip and last error. It's kept on the schedule row; there's no per-tick record.
_Avoid_: schedule history (that's its scheduled Tasks), status

**Project create grant**:
The step grant `create` with `project` scope, limited by labels: it lets a Task create top-level work items in its project, on platform `custom` keyed by a `platformKey` from the source system. A key the project already has returns that item, unchanged and with no `workItem.created`, rather than creating it twice. Like every non-native item, it can't be edited or relabelled in Scarn: it mirrors its source. A scheduled Task keeps only its step's `project` grants, so a `schedule` rule can't start a step with grants on `self` or `children`. It is how a scheduled Task makes work items for `workItem.created` automations to take on.
_Avoid_: grant alone (that's a managed connection's), child create (that's `create` scoped to `children`)

### Pipelines

**Pipeline run**:
One run of a pinned pipeline version, with its input, optionally about one work item. A run started with `.on(...)` (always so for a work-item rule) is about that work item: it shows on the work item, its step Tasks get `self`/`children` grants and `per: "workItem"` groups key on it, and the work item has at most one open run per pipeline. A run with no work item, started by a schedule, an integration event, the API or the CLI, has none of that: its steps keep only `project` grants and its questions live only on the run. Either way the run owns its step Tasks (`tasks.pipeline_run_id`). Ended runs are deleted after 30 days. See `docs/adr/0026-pipeline-runs-without-work-items.md`.
_Avoid_: execution (the API's older name), workflow run, pipeline execution

**Run attempt**:
One numbered go at a whole **Pipeline run**, never at a single step. Attempt 1 is the run as it started; a person starts the next one by re-running the run or a step, steering a step or overruling a route, and only once the run is settled (`succeeded`, `failed` or `cancelled`). Visits that don't run again are carried forward: the same visits, shared by every attempt that shows them. The run itself is always its latest attempt, and earlier ones are kept as they ended. Code says `runAttempt`; the UI says "Attempt" for this only. Proposed in `docs/adr/0044-run-attempts.md`.
_Avoid_: attempt (alone, in code; that's a Task run's **Attempt**), re-run (that's one action that starts an attempt), retry, run version

**Pass**:
One visit of a node that a loop in the pipeline sends the run back to, such as the second pass of a review step. Each pass is another visit of the same node within one **Run attempt**; no person started it over.
_Avoid_: attempt, iteration, retry

**Try**:
One Task run of a step's Task, as the UI names it. Scarn starts the next try automatically when one fails and the step's retry policy allows it, within the same visit. In code it's the **Attempt** of a turn (`VisitTask.attemptNumber`).
_Avoid_: attempt (in the UI; that's a **Run attempt**), pass

**Pipeline input**:
The values a pipeline declares with `input` (a JSON Schema, like a step's `inputSchema`) and a caller binds when it starts a run: a rule from its event refs, a person from the API or CLI. It is validated when the run is created and stored on the run, and refs inside the pipeline read it as `run.input.<path>`. A pipeline never reads a work item or its caller's event; whatever it needs from them comes in through its input.
_Avoid_: run args, parameters, `input.*` (inside a pipeline that's the source visit's input), `workItem.*` refs (removed)

**Run output**:
The value a pipeline declares with `output` (a JSON Schema) and its `succeed` nodes produce from their args when the run reaches them. It is validated and stored on the run; invalid output fails the run. A `fail` node produces none, and a reopened run (rerun or steer) loses its output until it completes again. It is what a run hands back to whoever started it, shown on the run page and in the API; nothing posts it anywhere. See `docs/adr/0027-slack-mentions-run-automations.md`.
_Avoid_: result (that's a step's), return value, summary (that's a Task's closing message)

**Conversation key**:
A project-scoped string a pipeline step names with `.settings({ conversation: … })`, usually from its **Pipeline input**, to work in one Conversation across runs. Every step with the same key shares the Conversation, and each resumes its own newest saved session in it. Runs on a key take turns: while a Task has the Conversation's floor, a visit of a keyed step waits with no Task, oldest first. A rule may also set a default key for its runs with `conversation`. The engine gives a key no meaning; a Slack mention rule keys by channel and thread, a webhook could key by an issue id. See `docs/adr/0027-slack-mentions-run-automations.md`.
_Avoid_: thread key (that's one value a key may hold), session key, conversation id (that's the row's id)

**Held run**:
A pipeline run a schedule or an event rule created but hasn't started, because `max` of its owner's runs were already open. For an event rule whose `concurrency` has a `key`, only runs with the same resolved key count. It is `active` with no visits and shows as `queued`; it starts when one of its owner's runs (with the same key) ends, oldest first. Cancelling it just ends it.
_Avoid_: pending run, waiting run (a run waits at a wait node), queued run (that's how it's shown, not what it is)

**Overrule**:
A person changing which routes of a node were taken after a rule already routed it, with a reason. The step's result stays as it was. See `docs/adr/0012-overrule-routes.md`.
_Avoid_: override (in code, use `overrule` everywhere), force, skip

**Overridable route**:
A route the author marked `overridable: true` (directly or through `next`), meaning it's a judgement call a person may overrule.

### Pipeline builder

**Builder session**:
One pass at building a **Setup** in the builder, identified by its designer chat's conversation id: agent step definitions, a pipeline and optionally a project automation, each draft item carrying `base` (null to create, or the active version it edits). Its draft versions carry it as `builder_session_id`, and the builder shows only its own session's latest drafts. A session starts when a member describes what should happen or picks a **Library entry** (a library pick, which saves the entry's build as the first draft, with no AI turn). Save makes the latest drafts active through a setup, all or nothing: a **Library setup** when they are exactly the build of one of the session's library picks, else a **Custom setup** (forked from the latest pick's entry, if any). The session is the setup's conversation: its first Save creates and turns on the setup, a later one updates it. Save fails on a stale `base` or when a key is git's or another setup's, offering a free base key. See `docs/adr/0029-designer-chats-and-drafts.md`.
_Avoid_: design session, builder conversation, draft session

**Draft version**:
A step definition version, pipeline graph version or automation version with status `draft`, saved by a **Builder session** beside the live versions. Live code (run starts, automation routes, schedules, standalone Tasks, publishing, the Pipelines & Automations lists) reads only the latest **active** version, so a draft version never runs, never fires and never appears in a live list. A draft pipeline version pins draft step versions from the same bundle. Each records `builder_session_id` and `saved_by_task_run_id` (null when a person saved it), and is kept, never deleted. Save makes it active.
_Avoid_: unpublished version, pending version, staged version

**Designer chat**:
A Chat whose chat config turns on the `designer` feature: short designer instructions, read-only git, the project's catalog in its first turn, and the `pipelineDraft:create` grant. A member starts one from the builder by describing what should happen or picking a **Library entry**; its conversation id is the **Builder session**, and so the conversation of the **Setup** its Save makes. It runs on a machine with an AI online for the project, reads the repo, suggests options in plain text (there is no question tool) and saves drafts with `scarn-save-pipeline-draft` during its turn. It can never Save. It is an ordinary chat otherwise, not a kind of conversation. See `docs/adr/0029-designer-chats-and-drafts.md`.
_Avoid_: designer conversation, designer kind, design session, `scarn pipelines design` (that's the CLI's TUI designer)

**Draft**:
A builder session's definitions as draft versions: what the builder shows as the graph. The agent saves one mid-turn with `scarn-save-pipeline-draft` (`POST /task-runs/:id/pipeline-drafts`, needing the `pipelineDraft:create` grant and the claiming user's `pipelines:write`), and gets validation errors and side-effect warnings back in the same turn; a person saves one by picking a **Library entry** or restoring an older draft. The session's latest draft is the current one; older ones stay as history, each noted under the message of the run that saved it. Save makes it live; a draft itself never runs. See `docs/adr/0029-designer-chats-and-drafts.md`.
_Avoid_: proposal, suggestion; draft alone for a step definition's `draft` status or a comment draft (name those in full)

### Setups and the Library

**Setup**:
The server's record that owns a group of definitions it created: steps, an optional pipeline and an optional project automation, all keyed from the setup's base key, which is unique per project among live setups. It is either a **Library setup** or a **Custom setup**, and is `active`, `graduating` or `graduated`; uninstalling archives it. A definition with a `setup_id` can be changed only by the setup's own actions, a **Builder session**'s Save, or a push that takes its key over; a definition without one is owned by git. Creating a setup turns it on; turning it off is disabling its automation. See `docs/adr/0030-setups-own-server-made-definitions.md`.
_Avoid_: install, installation (that's the act of creating a library setup), deployment, bundle

**Library setup**:
A **Setup** built from one **Library entry** at an exact package version with the member's options. The server runs the entry's `build`, so its definitions are exactly that build. It is changed only by Reconfigure (new options, same version) and Upgrade (same options, the server's newer SDK), and becomes a **Custom setup** through **Customize**. A builder session's Save creates one when the session's latest drafts are exactly the build of one of its library picks.
_Avoid_: installed entry, library instance

**Custom setup**:
A **Setup** whose definitions a **Builder session**'s Save wrote and that aren't exactly a library entry's build: started from the prompt box, a library pick changed in the chat, or a customized library setup (which keeps its entry as "forked from"). Its definitions are its active versions. It is changed only by a later Save from the same designer chat or from a Customize chat for it; it has no options, no Reconfigure and no Upgrade.
_Avoid_: user setup, forked setup, builder bundle

**Library**:
The catalog of **Library entries** members pick from on `/pipelines/new`. It is code in `@scarn/sdk/library` (`libraryCatalog`), versioned with the SDK, not rows. Only the `scarn` publisher for now. "Starters" is UI copy for the entries tagged `starter`.
_Avoid_: marketplace, registry (that's avoided for the **Connector catalog** too), template, starter (in prose), Step Library (the old name of the Steps tab)

**Library entry**:
One item in the **Library**, named `publisher/key` (`scarn/jira-import`), made with `defineLibraryEntry`: a name, a pitch, a description, tags, a default base key, an options schema, and a `build(options, { baseKey, key })` that returns steps and optionally a pipeline and an automation. The pipeline and automation take the base key; every step key is `key(suffix)`, `<baseKey>-<suffix>`, so an entry can be installed twice and never collides with short git keys. Its code steps are **Package entrypoints** in the same package.
_Avoid_: template, starter, recipe, package (that's the npm package that ships it)

**Customize**:
Turning a **Library setup** into a **Custom setup** by opening it in the builder and changing it in a designer chat. The session's first draft is the setup's definitions, each with `base` set to its active version; its Save keeps the keys, run history and enabled state, keeps `entry_ref` as "forked from", and drops the options and version, so Reconfigure and Upgrade go away. One way: a custom setup never becomes a library setup again.
_Avoid_: fork, eject, edit (a library setup is never edited in place)

**Graduating**:
A **Setup** some of whose keys a push has taken over: the push wrote its own version, cleared the definition's `setup_id` and set the key's `owned_until`, so git owns that key now. A graduating setup is frozen: Reconfigure, Upgrade and Customize are off; View as code and Uninstall still work, and Uninstall archives only the keys it still owns.
_Avoid_: migrating, partially synced, detached

**Graduated**:
A **Setup** that owns no keys any more, because pushes took every one over. It is kept, with the keys it once owned and when each left, so history survives.
_Avoid_: source-controlled setup (the definitions are source-controlled; the setup is not), retired, archived (that's what Uninstall does)

**Origin**:
What produced a step definition, pipeline graph or automation version: `push`, `library:<publisher/key>@<version>` or `builder`, stored with the acting user's id. A push also records the git commit and branch when the CLI can read them; a `builder` version is traced by its `builder_session_id` and `saved_by_task_run_id`, so the origin doesn't repeat them. Step versions are immutable: a changed step gets a new row with the next server-assigned version number, and the SDK's step `version` is not used.
_Avoid_: source (that's a code step's file), author, provenance

**Package entrypoint**:
A code step's entrypoint that names a function in a published package rather than a file in the checkout: `{ kind: "package", package, versionSpec, resolvedVersion, integrity, module, factory, options }`. `versionSpec` is an exact version for now; `resolvedVersion` is the version the server built with. The worker installs `package@resolvedVersion` into its own cache with scripts off, checks `integrity`, calls `factory(options)` from `module`, checks the step's key and runs its `fn`. Only registry versions: `git:`, `file:`, `workspace:`, `link:` and URL specs are rejected.
_Avoid_: library step, remote step, `sourceFile` entrypoint (that's the other kind)

### Wayfinding

**Map**:
A work item whose description charts the way from a fuzzy goal to its destination: what's decided, what's still fog and what's out of scope. Each of its child work items asks one question, and its labels say how that question gets answered.
_Avoid_: plan (that's what a map ends with), roadmap, ticket (say child work item)

**Frontier**:
A map's ready child work items: the questions that can be answered now. A Wayfinder word: the product's code speaks of ready child work items.
_Avoid_: ready queue, backlog, claimed (nothing claims a work item; a Task working on it is just a Task)

**Planner**:
The agent that charts a map: it folds its closed child work items' answers into the map and creates new ones. It never starts or waits on them; the map's automation does. Each round is a fresh Task that reads the map live and then charts, waits (changes nothing new) or finishes by writing the plan and closing the map.
_Avoid_: orchestrator, scheduler

### Asking about work

**Aside**:
A Chat a person starts from a step to ask about it, with the step's Task named in its first message. It never changes the step.
_Avoid_: side question, side chat, sub work item, step message, follow-up (that continues the same conversation)

**Conversation**:
The thread between agents and people. It never ends: it holds a series of Tasks, at most one of them live, and their messages, never what it is about. See `docs/adr/0022-conversations-never-end.md`.
_Avoid_: thread (in the UI, "thread" means a step's runs and messages); end, close (for conversations)

**Follow-up Task**:
A Task started in the same conversation by a person's message after the latest Task ended, or while it runs in default mode. It carries on from the Task it follows with the same access and config, but has no result schema, never pauses and never advances a pipeline.
_Avoid_: aside (that's a fresh Chat), continuation, reopen

**Steer**:
Redoing a pipeline step with a person's message: a new visit of the step whose Task continues the steered Task's conversation. It interrupts the turn running in that conversation, where a reply waits for it.
_Avoid_: retry (that tries the last turn again), follow-up

**Finish**:
Ending a paused `turns` Task successfully, by its agent or by a person. Only a Task in `turns` mode can finish; any other Task ends when it hands over.
_Avoid_: end, done, close (for conversations)

**Chat**:
A Task marked as a chat, whose input is its Conversation and whose behaviour comes from its chat config. It has no work item, step, result schema or `turns`; each message after its answer is a follow-up Task, not a run of the same Task. Being a chat is read from the mark, never inferred from a missing work item or schedule. Having no work item, it gets none of a work item's behavior (no blockers, no summary comment, no `self` grants); its grants, groups and git come from its chat config. It may be started by a person or by an integration, and with no person starting it, nobody is notified when it answers. A Slack mention fires automation rules, not a chat. See `docs/adr/0002-chat-is-a-task-without-work-item.md` and `docs/adr/0025-chats-are-configured.md`.
Shown to users as a Task; the UI never says chat.
_Avoid_: repo conversation (that's the feature's name), thread, aside (that's a Chat started from a step), ask

**Chat config**:
How a chat runs: its prompt (`instructions`, or Scarn's built-in chat prompt), environment, git (base branch and whether it gets credentials), concurrency, timeout and work item tools. It is resolved field by field when a conversation starts (what the person starting it chose, then the surface's override, then the project's chat defaults, then the built-in defaults) and copied onto the chat Task; a follow-up copies it from the Task it follows. With credentials, the agent pushes its own branch and Scarn records it for the next turn. See `docs/adr/0025-chats-are-configured.md`.
_Avoid_: chat settings (that's the page), chat kind, execution config (that's a step's)

**Chat defaults**:
A project's chat config, used by every chat the project starts unless a surface or the person starting it overrides a field. Fields left unset fall back to the built-in defaults, which match the original repo chat: built-in prompt, the repo's default environment and branch, read-only git, no limit, no timeout and no work item tools. Changing them affects new conversations only.
_Avoid_: chat template, default chat, global chat settings

### Outbox

**Outbox message**:
A row a use case writes in the same transaction as the change that causes it, telling Scarn to send something to an outside service (an email, a webhook) once that transaction commits. It holds references to what to send, never rendered content or secrets, and Scarn sends, retries and records it after commit. See `docs/adr/0021-transactional-outbox.md`.
_Avoid_: delivery (that's a notification delivery, the person-facing record), job, queue item, event (that's a domain event)

**Topic**:
The name of a kind of outbox message (`project-file.content-index`), which picks the outbox handler that sends it and the reader for its payload. A dedupe key is unique within a topic.
_Avoid_: channel (that's a notification channel), queue, type

**Outbox handler**:
The code registered once per topic that loads, renders and sends an outbox message at send time, reports whether it was sent, should be retried, failed, was cancelled or has an unknown outcome, and sets the topic's retry policy. It never runs inside a transaction while it sends.
_Avoid_: worker (that's the background worker), consumer, adapter (that's a notification channel's)

**Kick**:
The prompt dispatch of a request's new outbox messages, started by the code that owns the transaction once it commits. It only makes sending faster: a missing kick costs at most a minute, until the next sweep.
_Avoid_: flush, notify, trigger

**Sweep**:
One pass, once a minute, that claims every due outbox message across all topics and sends it, and recovers messages whose sender died mid-send. Sending is correct even if nothing but the sweep ever runs.
_Avoid_: tick (that's an automation schedule's pass), poll, cron, drain (that's the test helper that sweeps until nothing is due)

### Integrations

**Inbound event**:
A durable receipt of an event from an outside service, identified by its inbound event source and the provider's external delivery id. It is verified and stored before acknowledgement, then processed after the response; a sweep recovers receipts left unprocessed. Its status is `received`, `processed` or `failed`. A receipt may produce dispatches in several projects, or none; it is not a work item. See `docs/adr/0028-integration-events-run-automations.md`.
_Avoid_: integration event (that's what an automation reacts to), outbox message (that's outbound), job

**Inbound event source**:
The provider adapter, such as Slack or GitHub, that verifies an incoming delivery, identifies it, chooses what to store and processes the stored inbound event. Sources share the durable receive, process, sweep and prune lifecycle; provider-specific behavior stays with the source.
_Avoid_: source alone (that's where imported work items come from), integration (that's a project's link to a service)

**Dispatch**:
The recorded outcome of an inbound event matching one automation rule in one project: `started`, `held`, `skipped` or `failed`, with a reason and the Task or pipeline run when there is one. One GitHub event can dispatch to every matching rule in every project whose GitHub App integration covers its repo, and one Slack mention to every matching rule in every project whose Slack integration links its workspace. A rule whose limit (or the limit for its resolved `concurrency.key`) is full records a skipped dispatch with reason `concurrency_full`. An event with no matching project has no dispatches.
_Avoid_: delivery (that's the provider's incoming request), run (a dispatch may start nothing)

**Integration**:
A project's link to an outside service: an issue tracker it syncs from, or a chat workspace it receives events from. Its kind fixes its category (`issue_tracker` or `chat`); every integration has a status and a last error, and everything else belongs to its category. A project admin (`integrations:write`) adds and changes it.
_Avoid_: connection (that's a managed connection or an MCP connection), connector (that's a catalog entry for a service), source (that's where imported work items come from)

**Issue-tracker integration**:
An integration that syncs a project's work items from GitHub, Bitbucket or Jira. It has a platform, a scope of repos or project keys, and a last sync.
_Avoid_: tracker connection, sync, source (one issue-tracker integration may feed several sources)

**Slack installation**:
Scarn's bot installed in one Slack workspace, holding the bot token encrypted. There is one per workspace, shared by every project whose Slack integration points at it; the token never leaves the server. See `docs/adr/0023-slack-mentions-start-tasks.md`.
_Avoid_: Slack connection, Slack app (that's the app Scarn registers with Slack once), Slack token, workspace (that's Slack's own term for where it's installed)

**Slack integration**:
A project's chat integration that links it to one Slack installation's workspace, and nothing more: its scope is the workspace's `teamId`. Several projects may link to one workspace. A mention of @scarn in any channel the bot is in fires every matching `integrations.slack.mention` rule in every linked project's enabled automations; rules choose their channels with `when` on `event.slack.channelId`, so a rule without such a condition answers in every channel the bot is in, including other projects'. The integration holds no chat config and no channel list, posts nothing, and owns no runs or threads; acks and replies are steps that call the Slack MCP server. The former name `slack.mention` remains readable in stored automations and is a deprecated SDK alias for one release. Being in a channel the bot is in is the permission to mention @scarn: no Scarn account is needed. See `docs/adr/0042-slack-mentions-are-integration-events.md`.
_Avoid_: Slack connection (that's the Slack MCP connection steps post through), Slack bot, Slack channel, channel mapping (removed)
