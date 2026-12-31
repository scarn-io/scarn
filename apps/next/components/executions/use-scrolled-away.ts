"use client";

import { useEffect, useState, type RefObject } from "react";
import { STEP_TABS_BAR_HEIGHT } from "./step-page-tabs";

/**
 * Whether `target` has scrolled out of the top of `root` (under its sticky
 * tab bar), watched with an `IntersectionObserver` rather than a scroll
 * listener. Always `false` where the observer isn't available.
 */
export function useScrolledAway(
  target: RefObject<HTMLElement | null>,
  root: RefObject<HTMLElement | null>,
): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        const rootTop = entry.rootBounds?.top ?? 0;
        setAway(
          !entry.isIntersecting && entry.boundingClientRect.top < rootTop,
        );
      },
      {
        root: root.current,
        rootMargin: `-${String(STEP_TABS_BAR_HEIGHT)}px 0px 0px 0px`,
      },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [target, root]);
  return away;
}
