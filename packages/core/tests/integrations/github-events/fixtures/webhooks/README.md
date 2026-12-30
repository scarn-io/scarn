# GitHub webhook payload fixtures

These payloads are **not recorded deliveries**. They are adapted from GitHub's
published examples in
[`octokit/webhooks`](https://github.com/octokit/webhooks/tree/aa80c24a3f55354465b8b1438d33dd5602956d0d/payload-examples/api.github.com)
(commit `aa80c24a`):

| Fixture | Source |
| --- | --- |
| `check-suite-requested.json` | `check_suite/requested.payload.json` |
| `check-run-rerequested.json` | `check_run/rerequested.payload.json` |
| `check-suite-requested-fork.json` | `check-suite-requested.json`, edited |
| `check-run-rerequested-fork.json` | `check-run-rerequested.json`, edited |

Owners, repositories, users, emails, the App and free text are placeholders;
`node_id`s and most `repository`, `sender` and `app` fields are left out.

GitHub publishes no fork example. The `-fork` files set the suite's
`head_branch` to `null` and keep `pull_requests` empty, following the field
descriptions in `@octokit/webhooks-types`: "When the check suite's
`head_branch` is in a forked repository it will be `null` and the
`pull_requests` array will be empty." They don't show that GitHub sends such a
delivery to the base repository's App; that needs a live delivery to confirm.
