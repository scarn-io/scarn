"use client";

/**
 * The scrolling box around a conversation. It starts at the bottom, follows
 * new messages while you're within `NEAR_BOTTOM_PX` of the bottom, always
 * follows a message you send, and offers **Jump to latest** when you've
 * scrolled up. With `follow` off it is a plain scrolling box.
 *
 * With `pageScroll` it owns no scroller: the conversation flows in the
 * page's `scrollRef` element, and `footer` (the message box) sticks to that
 * element's bottom edge with Jump to latest just above it.
 */

import { Box, Fab, type BoxProps } from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { ConversationData } from "./use-conversation";

export const NEAR_BOTTOM_PX = 120;

const scrollToBottom = (
  element: HTMLElement | null,
  behavior: ScrollBehavior = "auto",
) => {
  if (!element) return;
  if (behavior === "smooth" && typeof element.scrollTo === "function") {
    element.scrollTo({ top: element.scrollHeight, behavior });
  } else {
    element.scrollTop = element.scrollHeight;
  }
};

const fabSx = {
  bgcolor: "background.paper",
  color: "text.primary",
  border: 1,
  borderColor: "divider",
  boxShadow: 3,
  "&:hover": { bgcolor: "background.paper" },
} as const;

export function ConversationScroller({
  data,
  follow = true,
  scrollRef,
  pageScroll = false,
  footer,
  px,
  testId,
  children,
}: {
  data: ConversationData;
  follow?: boolean;
  /** Shares the scrolling element with the caller (keyboard navigation, scrolling to a run). */
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** `scrollRef` is the page's scroller; this renders no scroller of its own. */
  pageScroll?: boolean;
  /** With `pageScroll`: sticks to the bottom under the conversation. */
  footer?: ReactNode;
  px?: BoxProps["px"];
  testId?: string;
  children: ReactNode;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = scrollRef ?? ownRef;
  const nearBottom = useRef(true);
  const seenLocal = useRef(data.localMessages.length);
  const [showJump, setShowJump] = useState(false);
  const messageCount = data.conversation?.messages.length ?? 0;
  const localCount = data.localMessages.length;
  const status = data.conversation?.status ?? null;

  const trackScroll = (element: HTMLElement) => {
    if (!follow) return;
    const distance =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    nearBottom.current = distance < NEAR_BOTTOM_PX;
    setShowJump(!nearBottom.current);
  };
  const trackScrollRef = useRef(trackScroll);
  trackScrollRef.current = trackScroll;

  useLayoutEffect(() => {
    if (!follow) return;
    const sentOne = localCount > seenLocal.current;
    seenLocal.current = localCount;
    if (sentOne) {
      nearBottom.current = true;
      setShowJump(false);
      scrollToBottom(ref.current, "smooth");
    } else if (nearBottom.current) {
      scrollToBottom(ref.current);
    }
  }, [follow, ref, messageCount, localCount, status]);

  useEffect(() => {
    const element = ref.current;
    if (!pageScroll || !element) return;
    const onScroll = () => {
      trackScrollRef.current(element);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
    };
  }, [pageScroll, ref]);

  const jump = (
    <Fab
      size="small"
      aria-label="Jump to latest"
      onClick={() => {
        scrollToBottom(ref.current, "smooth");
      }}
      sx={
        pageScroll
          ? {
              ...fabSx,
              position: "absolute",
              bottom: "calc(100% + 12px)",
              left: "50%",
              transform: "translateX(-50%)",
            }
          : {
              ...fabSx,
              position: "absolute",
              bottom: 12,
              left: "50%",
              transform: "translateX(-50%)",
            }
      }
    >
      <ArrowDownwardIcon fontSize="small" />
    </Fab>
  );

  if (pageScroll) {
    return (
      <Box
        data-testid={testId}
        sx={{
          flex: "1 0 auto",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Box sx={{ flex: "1 0 auto", px }}>{children}</Box>
        <Box
          sx={{
            position: "sticky",
            bottom: 0,
            zIndex: 2,
            backgroundColor: "background.default",
          }}
        >
          {follow && showJump ? jump : null}
          {footer}
        </Box>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        position: "relative",
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Box
        ref={ref}
        data-testid={testId}
        onScroll={(event) => {
          trackScroll(event.currentTarget);
        }}
        sx={{ flex: 1, minHeight: 0, overflowY: "auto", px }}
      >
        {children}
      </Box>
      {follow && showJump ? jump : null}
    </Box>
  );
}
