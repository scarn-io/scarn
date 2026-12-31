"use client";

import { useMemo } from "react";
import type { ConversationData } from "@/components/conversations/use-conversation";
import { messagesBefore } from "./attempt-conversation";

/** The conversation as it stood when the next attempt started; `null` is all of it. */
export function useConversationBefore(
  data: ConversationData,
  nextStartedAt: string | null,
): ConversationData {
  return useMemo(
    () =>
      data.conversation && nextStartedAt !== null
        ? {
            ...data,
            conversation: {
              ...data.conversation,
              messages: messagesBefore(
                data.conversation.messages,
                nextStartedAt,
              ),
            },
          }
        : data,
    [data, nextStartedAt],
  );
}
