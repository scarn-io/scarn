"use client";

import { Box, Link, Stack, Typography } from "@mui/material";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import type { ConversationContract } from "@scarn/api/frontend-contracts";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { colors } from "@scarn/design-tokens";
import { ChatStatusLine } from "@/components/conversations/chat-status";
import {
  ConversationMessage,
  LocalMessage,
} from "@/components/conversations/conversation-messages";
import { ConversationMessageBox } from "@/components/conversations/conversation-panel";
import { ConversationScroller } from "@/components/conversations/conversation-scroller";
import type { ConversationData } from "@/components/conversations/use-conversation";
import { ThinkingIndicator } from "@/components/executions/conversation-parts";
import type { BuilderDraftSummary } from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { SystemLine, TextLink } from "@/components/executions/thread-parts";
import {
  MachinePresenceLine,
  type MachinePresenceHint,
} from "@/components/machines/machine-presence-hint";
import { useProjectPath } from "@/components/project-route-context";
import { ChatFailure } from "@/components/tasks/task-chat-failure";
import type { BuilderBundle } from "./rename-bundle-key";
import type { BuilderDrafts } from "./use-builder-drafts";
import type {
  BuilderSaveResult,
  BuilderSaveState,
} from "./builder-save-state";
import type { OpenableLibraryEntry } from "./use-library";

/** Who the builder's chat names as the agent. */
const DESIGNER_NAME = "Scarn";

/** Where a draft is noted in the chat: after the first `at` messages. */
type DraftNote = {
  number: number;
  at: number;
  restoredFrom: number | null;
  /** The library entry a pick built it from, e.g. `scarn/bug-repro`. */
  pickedFrom: string | null;
};

/**
 * Places each draft in the chat (decision 21): under the last message of
 * the run that saved it, or after every message while that run has none
 * yet (mid-turn); a person's draft (a rename, a restore) after the
 * messages written before it. The starter's draft 1 heads the chat
 * instead, so it is left out.
 */
export function placeDraftNotes(
  history: BuilderDraftSummary[],
  messages: { taskRunId: string | null; createdAt: string }[],
  restored: Record<number, number>,
  starter: boolean,
): DraftNote[] {
  return history.flatMap((draft) => {
    if (starter && draft.number === 1 && draft.savedByTaskRunId === null) {
      return [];
    }
    const restoredFrom = restored[draft.number] ?? null;
    const pickedFrom = draft.libraryPick?.entryRef ?? null;
    if (draft.savedByTaskRunId !== null) {
      const last = lastIndex(
        messages,
        (message) => message.taskRunId === draft.savedByTaskRunId,
      );
      return [
        {
          number: draft.number,
          at: last === -1 ? messages.length : last + 1,
          restoredFrom,
          pickedFrom,
        },
      ];
    }
    const made = Date.parse(draft.createdAt);
    const before = lastIndex(
      messages,
      (message) => Date.parse(message.createdAt) <= made,
    );
    return [
      { number: draft.number, at: before + 1, restoredFrom, pickedFrom },
    ];
  });
}

function lastIndex<T>(items: T[], match: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item !== undefined && match(item)) return index;
  }
  return -1;
}

/** The titles of the pipeline's decision waits, where a run stops to ask a person. */
export function decisionTitles(pipeline: AnyJsonObject): string[] {
  const nodes = pipeline["nodes"];
  if (typeof nodes !== "object" || nodes === null || Array.isArray(nodes)) {
    return [];
  }
  return Object.entries(nodes).flatMap(([id, node]) => {
    if (typeof node !== "object" || node === null || Array.isArray(node)) {
      return [];
    }
    if (node["kind"] !== "wait" || node["for"] !== "decision") return [];
    return [typeof node["title"] === "string" ? node["title"] : id];
  });
}

function WhatHappensNext({
  starter,
  bundle,
  result,
}: {
  starter: OpenableLibraryEntry | null;
  bundle: BuilderBundle | null;
  result: BuilderSaveResult;
}) {
  const path = useProjectPath();
  const asks = bundle === null ? [] : decisionTitles(bundle.pipeline);
  const pipelineHref =
    result.pipeline === null
      ? null
      : `${path("pipelines")}?pipelineDefinitionId=${encodeURIComponent(result.pipeline.id)}`;
  return (
    <Stack
      spacing={1.25}
      aria-label="What happens next"
      role="group"
      sx={{
        p: 1.75,
        borderRadius: 1.5,
        border: 1,
        borderColor: colors.borderMuted,
        bgcolor: colors.bg,
      }}
    >
      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
        Saved and on. What happens next:
      </Typography>
      {starter?.trigger == null ? null : (
        <Typography sx={{ fontSize: 13.5, lineHeight: 1.6 }}>
          Starts on: <b>{starter.trigger}</b>
        </Typography>
      )}
      {asks.map((title) => (
        <Typography key={title} sx={{ fontSize: 13.5, lineHeight: 1.6 }}>
          Asks you in the{" "}
          <Link component={NextLink} href={path("inbox")}>
            Inbox
          </Link>{" "}
          before: <b>{title}</b>
        </Typography>
      ))}
      <Stack direction="row" spacing={2} sx={{ pt: 0.5, flexWrap: "wrap" }}>
        {result.setup === null ? null : (
          <Link
            component={NextLink}
            href={path("pipelines", "setups", result.setup.key)}
            sx={{ fontSize: 13 }}
          >
            Open setup {result.setup.key}
          </Link>
        )}
        {pipelineHref === null ? null : (
          <Link component={NextLink} href={pipelineHref} sx={{ fontSize: 13 }}>
            Open the pipeline
          </Link>
        )}
        <Link
          component={NextLink}
          href={path("pipelines")}
          sx={{ fontSize: 13 }}
        >
          Pipelines & Automations
        </Link>
      </Stack>
    </Stack>
  );
}

function TurnStatus({
  data,
  conversation,
}: {
  data: ConversationData;
  conversation: ConversationContract;
}) {
  switch (conversation.state) {
    case "running":
      return <ThinkingIndicator label="Working…" />;
    case "queued":
    case "retry_queued":
      return (
        <ChatStatusLine conversation={conversation} agentName={DESIGNER_NAME} />
      );
    case "failed":
      return <ChatFailure data={data} conversation={conversation} />;
    default:
      return null;
  }
}

function DraftSaved({
  note,
  onView,
}: {
  note: DraftNote;
  onView: (number: number) => void;
}) {
  return (
    <SystemLine icon="✓">
      {note.restoredFrom === null
        ? `Saved draft ${String(note.number)}`
        : `Restored draft ${String(note.restoredFrom)} as draft ${String(note.number)}`}
      {note.pickedFrom === null ? "" : ` from ${note.pickedFrom}`}
      {" · "}
      <TextLink
        onClick={() => {
          onView(note.number);
        }}
      >
        View
      </TextLink>
    </SystemLine>
  );
}

function Composer({
  data,
  presence,
}: {
  data: ConversationData;
  presence: MachinePresenceHint | null;
}) {
  if (data.conversation === null) return null;
  return (
    <Box sx={{ flexShrink: 0, px: 2 }}>
      {presence === null ? null : (
        <Box sx={{ pt: 1, px: 0.5 }}>
          <MachinePresenceLine hint={presence} />
        </Box>
      )}
      {presence?.kind === "offline" ? (
        <Box sx={{ pb: "max(12px, env(safe-area-inset-bottom))" }} />
      ) : (
        <ConversationMessageBox
          data={data}
          agentName={DESIGNER_NAME}
          mode="chat"
          alwaysOpen
        />
      )}
    </Box>
  );
}

/**
 * The workspace's chat column: the designer chat. A starter's intro and
 * its first draft head it; then the chat's messages, each draft noted
 * where it was saved ("Saved draft 3 · View"; see `placeDraftNotes`),
 * "Working…" while a turn runs, and, once saved, what happens next with a
 * link to its setup. A library pick's options form (`options`) follows the
 * intro. The
 * composer under it sends follow-ups; it is closed while no machine is
 * online for the project (`presence` is `offline`).
 */
export function BuilderChat({
  starter,
  bundle,
  state,
  chat,
  drafts,
  presence,
  options = null,
}: {
  starter: OpenableLibraryEntry | null;
  bundle: BuilderBundle | null;
  state: BuilderSaveState;
  chat: ConversationData;
  drafts: BuilderDrafts;
  presence: MachinePresenceHint | null;
  options?: ReactNode;
}) {
  const router = useRouter();
  const path = useProjectPath();
  const { conversation } = chat;
  const messages = conversation?.messages ?? [];
  const notes = placeDraftNotes(
    drafts.history,
    messages,
    drafts.restored,
    starter !== null,
  );
  const notesAt = (at: number) =>
    notes
      .filter((note) => note.at === at)
      .map((note) => (
        <DraftSaved key={note.number} note={note} onView={drafts.view} />
      ));
  return (
    <Stack
      component="section"
      aria-label="Chat"
      sx={{ height: "100%", minHeight: 0 }}
    >
      <ConversationScroller data={chat} px={2.5}>
        <Stack spacing={2.5} sx={{ py: 2.5 }}>
          {starter === null ? null : (
            <Stack spacing={1}>
              <Typography sx={{ fontSize: 13.5, lineHeight: 1.6 }}>
                {starter.pitch}
                {starter.trigger === null ? null : (
                  <>
                    {" "}
                    It starts when: <b>{starter.trigger.toLowerCase()}</b>.
                  </>
                )}
              </Typography>
              <SystemLine icon="✓">
                Draft 1 · the {starter.name} starter
                {" · "}
                <TextLink
                  onClick={() => {
                    drafts.view(1);
                  }}
                >
                  View
                </TextLink>
              </SystemLine>
            </Stack>
          )}
          {options}
          {notesAt(0)}
          {messages.map((message, index) => (
            <Fragment key={message.id}>
              <ConversationMessage
                message={message}
                agentName={DESIGNER_NAME}
                onShowWork={() => {
                  if (conversation?.taskId) {
                    router.push(path("runs", "tasks", conversation.taskId));
                  }
                }}
              />
              {notesAt(index + 1)}
            </Fragment>
          ))}
          {chat.localMessages.map((message) => (
            <LocalMessage
              key={message.localId}
              message={message}
              onRetry={() => {
                void chat.retry(message.localId);
              }}
            />
          ))}
          {conversation === null ? null : (
            <TurnStatus data={chat} conversation={conversation} />
          )}
          {state.status === "saved" ? (
            <WhatHappensNext
              starter={starter}
              bundle={bundle}
              result={state.result}
            />
          ) : null}
        </Stack>
      </ConversationScroller>
      <Composer data={chat} presence={presence} />
    </Stack>
  );
}
