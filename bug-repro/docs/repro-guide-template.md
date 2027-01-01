# How to reproduce bugs in this repo

<!--
Copy this file to .bug-repro/guide.md in your repo and fill it in.
Delete the sections you don't need.

Don't put real credentials in it. Everyone who can read the repo can read this
file, and so can the agent. Use test accounts that only exist in local data.
-->

## Start the app

```sh
# Install, then start everything the app needs
```

- Runs at: `http://localhost:____`
- Needs these services: ____
- Needs these settings (names only, say where a safe local value comes from): ____

## Check that it is ready

```sh
# A command that succeeds only when the app is ready, such as:
# curl -fsS http://localhost:____/health
```

Usually takes about ____ seconds.

## Sign in

- Page: `http://localhost:____/____`
- How: ____

| Role | Test account     | Password or where to get it |
| ---- | ---------------- | --------------------------- |
| ____ | ____@example.com | ____                        |

## Test data

```sh
# Add test data
```

```sh
# Go back to a clean state between runs
```

## Run the CLI

```sh
# Build it, then run it from this checkout rather than an installed copy
```

## Known traps

- ____ (for example: the first page load is slow, or email is never sent locally)

## Keep out of public evidence

Reports may be public. These must not appear in text, screenshots or video:

- ____ (for example: internal host names, customer names, unreleased features)
