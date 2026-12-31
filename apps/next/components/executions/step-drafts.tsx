"use client";

/**
 * What a person has written on the run page and not sent, by visit and
 * composer. It lives above the step page, which is keyed by visit, so it
 * outlasts switching visit, tab or attempt; it is gone once the run page is
 * closed. A draft also knows whether it is being sent and why it was refused,
 * so leaving meanwhile can't send it twice or hide the refusal. Each hook
 * follows one draft, so typing re-renders only its composer.
 */

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { VisitActionOutcome } from "./use-execution-detail";

/** The composer a draft belongs to: steering, Ask, or a reply to the agent. */
export type StepDraftKind = "steer" | "ask" | "reply";

export type StepDraft = {
  /** Whether a person opened the composer; the reply box is always open. */
  open: boolean;
  body: string;
  quote: string | null;
  sending: boolean;
  /** Why the last send was refused, until the text changes; `""` when it wasn't. */
  error: string;
  /** A person has just opened the composer, which takes the focus once. */
  focus: boolean;
};

export type StepDraftEntry = StepDraft & {
  visitId: string;
  kind: StepDraftKind;
};

type StepDraftStore = {
  entries: () => readonly StepDraftEntry[];
  read: (kind: StepDraftKind, visitId: string | null) => StepDraft;
  /** Changes a draft; `null` drops it. */
  write: (
    kind: StepDraftKind,
    visitId: string | null,
    change: (draft: StepDraft) => StepDraft | null,
  ) => void;
  subscribe: (listener: () => void) => () => void;
};

const NO_DRAFT: StepDraft = {
  open: false,
  body: "",
  quote: null,
  sending: false,
  error: "",
  focus: false,
};

/** Drops from a draft what a successful send delivered. */
function withoutSent(current: StepDraft, sent: StepDraft): StepDraft | null {
  const body = current.body === sent.body ? "" : current.body;
  const quote = current.quote === sent.quote ? null : current.quote;
  return body === "" && quote === null
    ? null
    : { ...current, body, quote, sending: false };
}

function createStepDraftStore(): StepDraftStore {
  let entries: readonly StepDraftEntry[] = [];
  const listeners = new Set<() => void>();
  const read: StepDraftStore["read"] = (kind, visitId) =>
    entries.find((entry) => entry.kind === kind && entry.visitId === visitId) ??
    NO_DRAFT;
  return {
    entries: () => entries,
    read,
    write: (kind, visitId, change) => {
      if (visitId === null) return;
      const next = change(read(kind, visitId));
      const others = entries.filter(
        (entry) => entry.kind !== kind || entry.visitId !== visitId,
      );
      entries = next ? [...others, { ...next, kind, visitId }] : others;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const StepDraftsContext = createContext<StepDraftStore | null>(null);

export function StepDraftsProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createStepDraftStore);
  return (
    <StepDraftsContext.Provider value={store}>
      {children}
    </StepDraftsContext.Provider>
  );
}

function useStepDraftStore(): StepDraftStore {
  const store = useContext(StepDraftsContext);
  if (!store) {
    throw new Error("Step drafts must be used within a StepDraftsProvider");
  }
  return store;
}

/**
 * What `read` finds in the store, kept current; `read` must be stable. It
 * subscribes before the browser paints. `useSyncExternalStore` does so after,
 * and until then a composer that just appeared drops what is typed in it.
 */
function useStoreValue<T>(store: StepDraftStore, read: () => T): T {
  const [, setSeen] = useState(read);
  useLayoutEffect(() => {
    const update = () => {
      setSeen(read);
    };
    update();
    return store.subscribe(update);
  }, [store, read]);
  return read();
}

/** A composer's text and its setter, as `useState` returns them. */
export type DraftText = readonly [string, Dispatch<SetStateAction<string>>];

function useDraftIn(
  store: StepDraftStore,
  kind: StepDraftKind,
  visitId: string | null,
) {
  const draft = useStoreValue(
    store,
    useCallback(() => store.read(kind, visitId), [store, kind, visitId]),
  );
  const actions = useMemo(
    () => ({
      open: () => {
        store.write(kind, visitId, (current) => ({
          ...current,
          open: true,
          focus: true,
        }));
      },
      /** The composer took the focus. */
      focused: () => {
        store.write(kind, visitId, (current) => ({ ...current, focus: false }));
      },
      /** Text keeps the composer open, also once its quote is removed. */
      setBody: (next: SetStateAction<string>) => {
        store.write(kind, visitId, (current) => {
          const body = typeof next === "function" ? next(current.body) : next;
          const open = current.open || body !== "";
          const error = body === current.body ? current.error : "";
          return { ...current, body, open, error };
        });
      },
      clearQuote: () => {
        store.write(kind, visitId, (current) => ({
          ...current,
          quote: null,
          error: "",
        }));
      },
      /**
       * Runs `request` unless one is already running, then drops what was sent
       * or keeps the reason it was refused. Resolves whether it went through.
       */
      send: async (
        request: () => PromiseLike<VisitActionOutcome>,
      ): Promise<boolean> => {
        const sent = store.read(kind, visitId);
        if (sent.sending) return false;
        store.write(kind, visitId, (current) => ({
          ...current,
          sending: true,
          error: "",
        }));
        const outcome = await request();
        store.write(kind, visitId, (current) =>
          outcome.ok
            ? withoutSent(current, sent)
            : { ...current, sending: false, error: outcome.error },
        );
        return outcome.ok;
      },
      clear: () => {
        store.write(kind, visitId, () => null);
      },
    }),
    [store, kind, visitId],
  );
  return { draft, ...actions };
}

export type ComposerDraft = ReturnType<typeof useDraftIn>;

/** One composer's draft on a visit. Its functions also work after unmounting. */
export function useStepDraft(
  kind: StepDraftKind,
  visitId: string | null,
): ComposerDraft {
  return useDraftIn(useStepDraftStore(), kind, visitId);
}

/** A draft that lasts only as long as the composer, for hosts that keep none. */
export function useOwnDraft(kind: StepDraftKind): ComposerDraft {
  const [store] = useState(createStepDraftStore);
  return useDraftIn(store, kind, "");
}

/**
 * Quotes agent text into the visit's steering message; `undefined` while that
 * message is being sent.
 */
export function useQuoteInDraft(
  visitId: string | null,
): ((quote: string) => void) | undefined {
  const store = useStepDraftStore();
  const sending = useStoreValue(
    store,
    useCallback(() => store.read("steer", visitId).sending, [store, visitId]),
  );
  const quoteInDraft = useCallback(
    (quote: string) => {
      store.write("steer", visitId, (current) => ({
        ...current,
        quote,
        error: "",
        focus: true,
      }));
    },
    [store, visitId],
  );
  return sending ? undefined : quoteInDraft;
}

/** Puts a reply that wasn't delivered back in the visit's reply box, above
 * what was written there since. */
export function useRestoreReply(
  visitId: string | null,
): (body: string, error: string) => void {
  const store = useStepDraftStore();
  return useCallback(
    (unsent: string, error: string) => {
      store.write("reply", visitId, (current) => ({
        ...current,
        open: true,
        body: [unsent, current.body]
          .filter((text) => text.trim() !== "")
          .join("\n\n"),
        error,
      }));
    },
    [store, visitId],
  );
}

/** Every draft on the page, and moving one to another visit or dropping it. */
export function useAllStepDrafts() {
  const store = useStepDraftStore();
  const entries = useStoreValue(store, store.entries);
  const discard = ({ kind, visitId }: StepDraftEntry) => {
    store.write(kind, visitId, () => null);
  };
  return {
    entries,
    discard,
    moveTo: (entry: StepDraftEntry, visitId: string) => {
      const { body, quote } = entry;
      store.write(entry.kind, visitId, () => ({
        ...NO_DRAFT,
        open: true,
        body,
        quote,
        focus: true,
      }));
      discard(entry);
    },
  };
}
