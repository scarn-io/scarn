/**
 * Changes the URL without a server round trip. Next.js syncs `useSearchParams`
 * with the History API, so UI-only state (dialog step, search, filter) stays
 * linkable and Back-able without re-rendering the page's server data.
 */
export function shallowPush(href: string): void {
  window.history.pushState(null, "", href);
}

export function shallowReplace(href: string): void {
  window.history.replaceState(null, "", href);
}
