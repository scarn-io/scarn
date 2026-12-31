"use client";

import { useEffect, useMemo, useRef } from "react";
import { ASK_TO_FINISH_MESSAGE } from "@/components/conversations/conversation-panel";
import type {
  ConversationActionOutcome,
  ConversationData,
} from "@/components/conversations/use-conversation";
import { useRestoreReply } from "./step-drafts";

/** `error` is `null` while the reply is being sent. */
type UnsentReply = { body: string; error: string | null };

/**
 * The visit's conversation, with replies that failed to send kept once the
 * step page goes away. Until then the chat shows them as failed messages;
 * afterwards, also when the failure only arrives then, they go back in the
 * visit's reply box.
 */
export function useUnsentReplies(
  data: ConversationData,
  visitId: string | null,
): ConversationData {
  const restore = useRestoreReply(visitId);
  const unsent = useRef(new Set<UnsentReply>());
  const left = useRef(false);

  useEffect(() => {
    const replies = unsent.current;
    left.current = false;
    return () => {
      left.current = true;
      const failed = [...replies].filter((reply) => reply.error !== null);
      if (failed.length === 0) return;
      restore(
        failed.map((reply) => reply.body).join("\n\n"),
        failed.at(-1)?.error ?? "",
      );
      for (const reply of failed) replies.delete(reply);
    };
  }, [restore]);

  return useMemo(() => {
    const track = async (
      reply: UnsentReply,
      delivery: Promise<ConversationActionOutcome>,
    ) => {
      reply.error = null;
      unsent.current.add(reply);
      const outcome = await delivery;
      if (outcome.ok || outcome.groupFull || left.current) {
        unsent.current.delete(reply);
      } else {
        reply.error = outcome.error;
      }
      if (!outcome.ok && left.current) restore(reply.body, outcome.error);
      return outcome;
    };
    return {
      ...data,
      send: (body) =>
        body === ASK_TO_FINISH_MESSAGE
          ? data.send(body)
          : track({ body, error: null }, data.send(body)),
      retry: (localId) => {
        const body = data.localMessages.find(
          (message) => message.localId === localId,
        )?.body;
        const reply = [...unsent.current].find(
          (candidate) => candidate.body === body && candidate.error !== null,
        );
        return reply ? track(reply, data.retry(localId)) : data.retry(localId);
      },
    };
  }, [data, restore]);
}
