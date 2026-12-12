---
title: Add from the Library
description: Turn on a ready-made pipeline from the Library as a setup, with your options and key
---

The Library holds ready-made pipelines: their steps, the pipeline, and
usually the [automation](/scarn/guides/automations/) that routes work items
to it. You pick one in the dashboard, fill in its options and save it;
there's nothing to install.

## Pick an entry

1. In your project, open **Pipelines & Automations** and start a new
   pipeline.
2. Choose **Library**. Starters come first; use the **Tag** filter to narrow
   the list. An entry the builder can't open is shown disabled, with the
   reason.
3. Pick an entry. A builder session opens with the entry's graph.

## Set its options and key

Next to the graph, the options form lists what the entry asks for, such as
a label or a repository. Change them and select **Apply options**: the graph
is rebuilt with them.

The **Key** field is the base key of everything the entry makes. Change it
if you want two copies of one entry, or if the key is already taken.

## Save it

Select **Save**. The steps, the pipeline and the automation are stored and
turned on at once, as one [setup](/scarn/guides/setups/). Select
**Open setup** to see it.

If you ask the designer chat to change the entry before you save, Save
makes a custom setup instead. See
[Library and custom setups](/scarn/guides/setups/#library-and-custom-setups).

Steps that work in your code still need a
[worker](/scarn/guides/workers/) to run them.

## Next

- [Start from a starter](/scarn/how-to/start-from-a-starter/): why the
  starters stop and ask before they post, and how to remove that question.
- [Move a setup into git by hand](/scarn/how-to/move-a-setup-into-git/):
  keep its definitions in your repository.
