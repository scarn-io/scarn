# How to reproduce bugs in this repo

For use inside the `.devcontainer/bug-repro` container, where the `bug-repro` pipeline runs. Dependencies are installed and Postgres is running when you start. Run everything from the repo root unless a step says otherwise.

**Only ever use the local server.** The CLI talks to the live Scarn server by default. The container already sets these, and a recording script's `terminal.env` needs them too:

```sh
export SCARN_BASE_URL=http://localhost:3000
export SCARN_TELEMETRY_DISABLED=1
export SCARN_LOG_LEVEL=silent   # keeps JSON logs out of transcripts
```

## Start the app

```sh
bun run db:migrate
bun run --filter @scarn/opencode-plugin build
nohup bun --env-file=.env run --filter @scarn/api dev > /tmp/api.log 2>&1 &
nohup bun --env-file=.env run --filter @scarn/next dev > /tmp/next.log 2>&1 &
```

Start the two servers like this. `bun run dev` doesn't work in this repo.

- Web app: `http://localhost:3000`. The browser also calls the API on `http://localhost:3001`.
- Artifact uploads need object storage. Start it only if the bug involves them:

  ```sh
  docker compose -f .devcontainer/bug-repro/storage.compose.yml up -d --wait storage
  docker compose -f .devcontainer/bug-repro/storage.compose.yml run --rm create-bucket
  ```

- Docker runs inside this container, separate from the host's. Tests that start a database with testcontainers work.

## Check that it is ready

```sh
until curl -fs -o /dev/null http://localhost:3000/login && curl -s -o /dev/null http://localhost:3001; do sleep 1; done
```

This usually takes a few seconds. If it takes more than two minutes, read `/tmp/api.log` and `/tmp/next.log`. Project pages answer 404 when the API isn't running.

## Sign in

Use the API, not the login form. The form can corrupt an email typed before the page has finished loading.

```js
await page.request.post("http://localhost:3000/api/dev/login", {
  data: { email: "local-dev@scarn.local" },
});
await page.goto("http://localhost:3000/local-dev/acme-sandbox");
```

A successful sign-in answers 204 and sets the session cookie. `local-dev@scarn.local` is a made-up local account with no password. It owns the seeded project.

## Test data

```sh
bun run --filter @scarn/local-dev seed -- --queue-all
```

This creates the `acme-sandbox` project with work items and queued runs. Run it again to go back to a clean state: it deletes the project's work items, runs and tasks first. Leave out `-- --queue-all` for a project with no runs. `packages/local-dev/README.md` lists what each item is for.

## Run the CLI

Run it from source, in the seeded checkout. In this repo's own checkout it looks for a project that doesn't exist locally.

```sh
cd ~/.scarn-local-dev/acme-shop
bun <repo root>/apps/cli/src/index.ts runs list
```

For readable recordings, define a shell function or a small wrapper named `scarn`. The seed command signs the CLI in.

## Write a test

Read `AGENTS.md` for where tests live. Run one file from its workspace, such as `cd packages/core && bun test <path>`. Unit tests are quickest. Integration tests start Postgres in Docker; the first one downloads the image.

## Known traps

- This repo is a mirror. Some things in Scarn aren't in it, such as the hosted service's billing and infrastructure. Use `cannot-test` for a bug that needs them.
- Queued runs stay queued, because no worker is running. That is enough for most bugs. Don't start a worker unless the bug needs one: its agent steps need an AI provider.
- IDs change on every seed, so read them from `runs list` or the page.
- The first visit to each page is slow while it compiles. Open it once before you record.

## Keep out of public evidence

The report is public. This repo is public too, so its code and file paths are fine to quote. Leave these out of text, screenshots and video:

- Anything from the live Scarn server, including real project names, runs and users.
- The contents of `.env` and `~/.scarn/auth.jsonc`.
- People's names and email addresses, even if the issue mentions them.
