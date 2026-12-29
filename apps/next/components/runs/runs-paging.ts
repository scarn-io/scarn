"use client";

/**
 * Cursor paging for the Runs list. A cursor says where a page starts in the
 * list but not how far in that is, so when Next opens a page the tab's
 * session storage remembers the page's first row number and the cursor of
 * the page before it. A page opened from a shared link has neither: its
 * range is unknown and Previous goes back to the first page.
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";
import { runsNavHref, type RunsNav } from "./runs-params";

type PageMark = { start: number; previous: string | null };

const MAX_MARKS = 200;

/**
 * The steps Next took in this document, newest last, so Previous knows when
 * the history entry before the current one is the page before it. Module
 * scope keeps it across the remount a navigation can cause; a reload
 * clears it.
 */
const pushedPages: { from: string; to: string }[] = [];

/** Drops the steps the list has since left, by Back or by any other link. */
function settlePushedPages(here: string): void {
  while (pushedPages.length > 0 && pushedPages.at(-1)?.to !== here) {
    if (pushedPages.pop()?.from === here) return;
  }
}

const marksKey = (projectId: string) => `scarn:runs:pages:${projectId}`;

const markKey = (q: string, cursor: string) => `${q}\n${cursor}`;

function readMarks(projectId: string): Record<string, PageMark> {
  try {
    const raw = window.sessionStorage.getItem(marksKey(projectId));
    return raw ? (JSON.parse(raw) as Record<string, PageMark>) : {};
  } catch {
    return {};
  }
}

function writeMark(
  projectId: string,
  q: string,
  cursor: string,
  mark: PageMark,
): void {
  const entries = Object.entries(readMarks(projectId)).filter(
    ([key]) => key !== markKey(q, cursor),
  );
  entries.push([markKey(q, cursor), mark]);
  try {
    window.sessionStorage.setItem(
      marksKey(projectId),
      JSON.stringify(Object.fromEntries(entries.slice(-MAX_MARKS))),
    );
  } catch {
    return;
  }
}

/** What Next remembered about the page `nav` shows, if it opened it. */
function markOf(projectId: string, nav: RunsNav): PageMark | null {
  if (nav.cursor === undefined) return null;
  return readMarks(projectId)[markKey(nav.q, nav.cursor)] ?? null;
}

export type RunsPaging = {
  /** The page's first row number, or `null` when it isn't known. */
  start: number | null;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
};

/**
 * Previous and Next for the page `nav` shows, holding `shown` rows. Next
 * pushes the next cursor into the URL. Previous steps back through history
 * when Next opened this page from the one before it, else it opens the
 * page before (or the first page when that isn't known).
 */
export function useRunsPaging({
  projectId,
  pathname,
  nav,
  nextCursor,
  shown,
}: {
  projectId: string;
  pathname: string;
  nav: RunsNav;
  nextCursor: string | null;
  shown: number;
}): RunsPaging {
  const router = useRouter();
  const mark = markOf(projectId, nav);
  const start = nav.cursor === undefined ? 1 : (mark?.start ?? null);
  const here = runsNavHref(pathname, nav);
  useEffect(() => {
    settlePushedPages(here);
  }, [here]);

  const onNext = useCallback(() => {
    if (nextCursor === null) return;
    writeMark(projectId, nav.q, nextCursor, {
      start: (start ?? 1) + shown,
      previous: nav.cursor ?? null,
    });
    const to = runsNavHref(pathname, { q: nav.q, cursor: nextCursor });
    pushedPages.push({ from: here, to });
    router.push(to, { scroll: false });
  }, [nextCursor, projectId, nav, start, shown, pathname, here, router]);

  const onPrevious = useCallback(() => {
    if (nav.cursor === undefined) return;
    if (pushedPages.at(-1)?.to === here) {
      pushedPages.pop();
      router.back();
      return;
    }
    const previous = mark?.previous ?? null;
    const target: RunsNav =
      previous === null ? { q: nav.q } : { q: nav.q, cursor: previous };
    router.push(runsNavHref(pathname, target), { scroll: false });
  }, [nav, here, mark, pathname, router]);

  return {
    start,
    hasPrevious: nav.cursor !== undefined,
    hasNext: nextCursor !== null,
    onPrevious,
    onNext,
  };
}
