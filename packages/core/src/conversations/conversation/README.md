# Conversation

A conversation between an agent and people. A conversation holds one or more Tasks (`tasks.conversation_id`); its latest Task is the newest by `created_at` (then `id`), and at most one of them is not ended. The first is opened by its agent's first hand-over (`tasks/task/application/hand-over.ts`); a pipeline step visit reaches it through its Task. The domain knows nothing of Tasks or runs: they point at a conversation from above, and nothing here imports `tasks/` or `pipeline-executions/`. `agentMessageBody` (`domain/agent-message-body.ts`) cuts an agent's message to 10,000 characters.

## Tables

- `conversations`: `project_id`, a nullable `work_item_id`, and `status`. A conversation never closes: its Tasks end. A conversation doesn't record who it waits on: Task reads work that out from the work item and the Task (`tasks/`).
- `conversation_messages`: `author_kind` (`agent`, `person` or `system`), `author_user_id` (null for agent messages and for a person message from outside Scarn), `author_external_json` (`{ provider, id, displayName }`, set exactly when a person message has no `author_user_id`, e.g. a Slack user; the `conversation_messages_author_check` CHECK enforces both; the display name is collapsed to one line of at most 80 characters and shown to the agent as `<name> (via <provider>)`), `task_run_id` (the attempt that wrote an agent message), `delivered_to_task_run_id` (the attempt a person or system message reached) and `body` (trimmed, 1 to 20,000 characters, checked by the entity).

A conversation is separate from the work item's comments: nothing here writes a comment.

## Status

```
working ── the agent ends its turn ──→ idle
any ── a person message ──→ queued
queued ── deliverPendingMessages ──→ working
working | idle ── its latest Task ends ──→ idle
queued ── its latest Task ends ──→ queued (a retry takes the messages)
```

A step visit's conversation starts `idle`, opened by the agent's first hand-off; a chat starts `queued`. "Waiting on you" is not a conversation status: it is the latest Task being `waiting_for_person`. A person may always send a message (`application/send-message.ts`): it queues the Task's next turn when the Task is paused, or waits for the running turn to end, which takes it next (rule 5). **Finish** (`POST /tasks/:taskId/finish`, `tasks/task/application/finish-task.ts`) ends a paused `turns` Task with no result schema; it is refused with `TASK_NOT_FINISHABLE` (422) otherwise, or while a turn waits.

## Writes

`application/conversation-messages.ts` and `application/send-message.ts`. Each locks the conversation row (`ConversationRepo.lock`), so it must run in a transaction:

- `sendMessage` (`send-message.ts`): a person's message, needing `comments:write` on the project. It queues the next turn of a paused Task.
- `postConversationSystemMessage`: a `system` message for an action a person took without writing ("Alex finished the Task"), with the conversation's next status. The caller checks permissions.
- `deliverPendingMessages(conversationId, taskRunId, deps, tx)`: hands every undelivered person and system message to `taskRunId` and moves the conversation to `working`. It does nothing unless the conversation is `queued`. Once it runs, later messages are refused until the agent hands over again. The worker context runs it when a continuation fetches its context, and for a repo conversation (chat) on every run, found through the Task's `conversationId` (`tasks/task-run/application/task-run-worker-context-conversation.ts`). A chat's current turn is the person messages after the latest agent message, so a retry replays that turn whether or not it was already delivered.

Advancing the run on a message lives in `pipeline-executions/pipeline-run/application/conversation-and-advance.ts`, and the reads (with the visit and `endsWith`) in `get-conversation.ts` there. Agent messages are written by the pipeline's command writer.

## Not built yet

- Conversations outside a pipeline step (standalone chats) and a `conversations:write` permission.
