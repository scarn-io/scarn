---
title: Setups
description: What a setup owns, library and custom setups, owner badges, the setup page, and how a push takes a setup over
---

A setup is what the dashboard's builder saves. It owns the definitions it
made on the server (its steps, its pipeline and, usually, its project
automation) under one base key. Everything a setup owns changes together,
from the setup page, and nothing else may change it, except a push from git.

Definitions you push from `.scarn/pipeline-builder/` aren't in a setup:
git owns them.

## Library and custom setups

| Kind    | Made by                                                     | Changes with             |
| ------- | ----------------------------------------------------------- | ------------------------ |
| Library | Saving a [Library](/scarn/how-to/add-from-the-library/) entry as built from your options | Reconfigure, Upgrade     |
| Custom  | Saving anything else: a pipeline you described, or a Library entry you changed in the designer chat | A later Save from its chat |

When you change a picked entry's draft in the chat, Save forks it into a
custom setup; the setup remembers the entry it came from.

## Who owns what

Every pipeline and automation on **Pipelines & Automations** carries an
owner badge:

| Badge        | Owner                    |
| ------------ | ------------------------ |
| From library | A library setup          |
| Custom       | A custom setup           |
| In git       | Your repository, by push |

Filter the list with **Owner**. From the CLI,
[`scarn pipelines list`](/scarn/reference/cli/#scarn-pipelines-list) and
[`scarn automations list`](/scarn/reference/cli/#scarn-automations-list)
show the same owner as `git`, `setup:<key>` or `setup:<key> (custom)`.

## The setup page

Open a setup from its badge, or with **Open setup** after Save. It lists
every key the setup owns or owned, and its actions:

- **Reconfigure**: change a library setup's options. Its definitions are
  rebuilt from the same entry version.
- **Upgrade**: shown when **Upgrade available**. Rebuilds a library setup
  with the same options from the entry's newer version.
- **Uninstall**: archives what the setup owns. It's refused while another
  definition still uses one of its steps.
- **View as code**: the setup as SDK files you can commit. See
  [Move a setup into git by hand](/scarn/how-to/move-a-setup-into-git/).

## A push takes over

A [`scarn pipelines push`](/scarn/reference/cli/#scarn-pipelines-push-project)
that defines a key a setup owns takes that key over: the pushed version
becomes the active one and git owns the key from then on. The push says so:

```text
triage: now source-controlled (was setup "jira-import")
```

The setup is then **Graduating**: it still owns its other keys, but
Reconfigure and Upgrade are off. Once a push has taken every key, it's
**Graduated**, and the push prints
`setup "jira-import" graduated: everything it owned is now in git`. A
graduated setup owns nothing; its page keeps the history of what it owned.
