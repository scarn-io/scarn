"use client";

import { useCallback, useState } from "react";
import { parseApiError } from "@/app/_lib/api-error";

export type PagedListing<Item> = {
  items: Item[];
  hasMore: boolean;
  isLoadingMore: boolean;
  error: string | null;
  loadMore: () => void;
};

type Page<Item> = { items: Item[]; nextAfter: string | null };

/**
 * A listing seeded with its first page from the server, which fetches the
 * next pages with `fetchPage(after)` on demand. A new first page (after a
 * `router.refresh()`) replaces what was loaded. Remount it (with a `key`)
 * when what it lists changes.
 */
export function usePagedListing<Item>(
  initial: Page<Item>,
  fetchPage: (
    after: string,
  ) => Promise<{ data: Page<Item> | null; error: unknown }>,
  fallback: string,
): PagedListing<Item> {
  const [seed, setSeed] = useState(initial);
  const [items, setItems] = useState(initial.items);
  const [nextAfter, setNextAfter] = useState(initial.nextAfter);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (seed !== initial) {
    setSeed(initial);
    setItems(initial.items);
    setNextAfter(initial.nextAfter);
    setError(null);
  }

  const loadMore = useCallback(() => {
    if (nextAfter === null) return;
    setError(null);
    setIsLoadingMore(true);
    void fetchPage(nextAfter)
      .then(({ data, error: fetchError }) => {
        if (fetchError || data === null) {
          setError(parseApiError(fetchError, fallback));
          return;
        }
        setItems((current) => [...current, ...data.items]);
        setNextAfter(data.nextAfter);
      })
      .catch(() => {
        setError(fallback);
      })
      .finally(() => {
        setIsLoadingMore(false);
      });
  }, [fallback, fetchPage, nextAfter]);

  return {
    items,
    hasMore: nextAfter !== null,
    isLoadingMore,
    error,
    loadMore,
  };
}
