---
title: Set up chats
description: Choose how your project's chats run — prompt, environment, git, limits and work item tools
---

A chat is a conversation with an agent about your repo, outside any pipeline.
How it runs comes from the project's **chat defaults**.

## Set the chat defaults

Open **Project settings → Chat defaults**. Changing them needs permission to
change settings (admins, by default).

| Field           | What it does                                                                                                             | Default                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| Prompt          | Your instructions **replace** Scarn's built-in prompt. Scarn still tells the agent about the conversation and its tools. | Scarn's built-in prompt   |
| Environment     | A [named environment](/scarn/guides/environments/) to run chats in.                                                      | The repo's default        |
| Base branch     | The branch chats start on. May use `{{env.NAME}}` from the environment.                                                  | The repo's default branch |
| Agent can push  | Lets the agent push its own branches. See [Git and branches](#git-and-branches).                                         | Off (read-only)           |
| Concurrency     | How many chats run at once, and a shared group. See [Limits](#limits).                                                   | No limit                  |
| Timeout         | Each run's time limit, in seconds.                                                                                       | None                      |
| Work item tools | Read and create work items. See [Work item tools](#work-item-tools).                                                     | None                      |

**Changes apply to new conversations only.** A chat keeps its settings for
every later message.

**Chat options** in the new-chat composer overrides the environment, base
branch or "Agent can push" for that one chat.

## Git and branches

A chat checks out its base branch. Without "Agent can push", the agent can't
push, so it proposes changes in its answer.

With **Agent can push**, a chat started by someone with `code:write` holds
the [repo grant](/scarn/guides/repo-access/#the-repo-grant), and git in its
container gets a credential that can push: a token from the project's GitHub
App, or the worker's own git credentials (see
[Credential sources](/scarn/guides/repo-access/#credential-sources)). Scarn
asks the agent to push a feature branch and name it in its answer. A chat
without the grant can
[ask for it](/scarn/how-to/let-an-agent-ask-for-access/#ask-to-push).

:::caution
Agents in chats can push branches to this repo. Protect your base branch: the
prompt only asks the agent not to push it, and branch protection is what
stops it. Don't put the Scarn GitHub App on its bypass list.
:::

When a run ends on a branch the agent pushed, the next message in the
conversation starts on that branch. Scarn never pushes a chat's branch itself.
A worker's owner can withhold credentials with
[`SCARN_GIT_CREDENTIALS=off`](/scarn/guides/workers/#git-credentials).

## Limits

- **Own limit:** _Max running_ chats run at once across the project, and
  _Max waiting_ more wait for a place.
- **Concurrency group:** a named `per: "project"` group that chats share with
  steps. See [Limiting concurrency](/scarn/guides/steps/#limiting-concurrency).

When a limit is full with room to wait, the chat waits. With no room, the
message is refused with `409 Scarn.ConcurrencyGroupFull`. Every message in a
conversation joins the same limits. You can't delete an environment or group
the chat defaults use.

## Work item tools

A chat can **read** the project's work items and **create** work items with
the labels you list. Other actions aren't available, and a chat can't
[ask for more access](/scarn/how-to/let-an-agent-ask-for-access/).

## What a chat can read

Every agent run, in a chat or a step, can read a Task in its project by id
(status, messages, transcript), with the access of the person whose worker
runs it.

:::caution
An agent can read any Task in the project that its worker's owner can read,
including other chats' transcripts, and anyone who can talk to a chat can ask
it about them. Keep that in mind before letting many people talk to an agent,
such as a Slack channel through [@scarn](/scarn/how-to/slack/).
:::
