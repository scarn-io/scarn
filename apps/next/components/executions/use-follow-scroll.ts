"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

/** Distance (px) from the bottom within which the container counts as pinned. */
export const FOLLOW_PIN_THRESHOLD_PX = 80;

function isPinned(el: HTMLElement): boolean {
  return (
    el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PIN_THRESHOLD_PX
  );
}

function scrollToBottom(el: HTMLElement) {
  el.scrollTop = el.scrollHeight;
}

function isTextEntry(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA")
  );
}

/** Input that moves a scroller by the reader's hand rather than by code. */
const READER_SCROLL_EVENTS = [
  "wheel",
  "touchstart",
  "pointerdown",
  "keydown",
] as const;

/**
 * Terminal-style follow for a scroll container. While the container is pinned
 * to its bottom, new content (a change in `contentCount`) scrolls it back to
 * the bottom; scrolling up stops following, and `unseen` counts the content
 * that has arrived since. `jumpToLatest` scrolls down and resets the count.
 *
 * `unpin` stops following for a programmatic move (jumping to a search match
 * or an error line): follow stays off, even if that move lands near the
 * bottom, until the reader scrolls by hand (wheel, touch, pointer or key on
 * the container) back to the bottom, or calls `jumpToLatest`.
 *
 * `contentCount` is a count of content units (e.g. log lines) so the unseen
 * delta is meaningful. Follow is decided by the scroll gesture alone and kept
 * on a ref, so reaching the bottom never re-triggers a programmatic scroll.
 */
export function useFollowScroll(
  ref: RefObject<HTMLElement | null>,
  contentCount: number,
  { initiallyPinned = true }: { initiallyPinned?: boolean } = {},
): { unseen: number; jumpToLatest: () => void; unpin: () => void } {
  const pinnedRef = useRef(initiallyPinned);
  const heldRef = useRef(false);
  const seenCountRef = useRef(contentCount);
  const contentCountRef = useRef(contentCount);
  const [unseen, setUnseen] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      if (heldRef.current) return;
      // A shared page scroller fires `scroll` when its content shrinks under
      // it (a tab change); with nothing to scroll that says nothing about
      // where the reader is, so follow stays as it was.
      if (el.scrollHeight <= el.clientHeight) return;
      const pinned = isPinned(el);
      pinnedRef.current = pinned;
      if (pinned) {
        seenCountRef.current = contentCountRef.current;
        setUnseen(0);
      }
    };
    const onReaderInput = (event: Event) => {
      if (event.type === "keydown" && isTextEntry(event.target)) return;
      heldRef.current = false;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    for (const type of READER_SCROLL_EVENTS) {
      el.addEventListener(type, onReaderInput, { passive: true });
    }
    return () => {
      el.removeEventListener("scroll", onScroll);
      for (const type of READER_SCROLL_EVENTS) {
        el.removeEventListener(type, onReaderInput);
      }
    };
  }, [ref]);

  useEffect(() => {
    contentCountRef.current = contentCount;
    if (pinnedRef.current) {
      const el = ref.current;
      if (el) scrollToBottom(el);
      seenCountRef.current = contentCount;
      setUnseen(0);
    } else {
      setUnseen(Math.max(0, contentCount - seenCountRef.current));
    }
  }, [ref, contentCount]);

  const jumpToLatest = useCallback(() => {
    const el = ref.current;
    if (el) scrollToBottom(el);
    pinnedRef.current = true;
    heldRef.current = false;
    seenCountRef.current = contentCountRef.current;
    setUnseen(0);
  }, [ref]);

  const unpin = useCallback(() => {
    pinnedRef.current = false;
    heldRef.current = true;
  }, []);

  return { unseen, jumpToLatest, unpin };
}
