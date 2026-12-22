"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type SignInStatus =
  "idle" | "waiting" | "confirm" | "connected" | "failed";

/** Opens only from a user gesture; a retained blank handle supports async OAuth starts. */
export function openSignInTab(url = "") {
  let tab: Window | null = null;
  try {
    tab = window.open(url, "_blank");
    if (tab) tab.opener = null;
  } catch {
    return null;
  }
  return tab;
}

export function useNewTabSignIn(
  checkLatest: (signal: AbortSignal) => Promise<SignInStatus>,
) {
  const [status, setStatus] = useState<SignInStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(false);
  const active = useRef(false);
  const starting = useRef(false);
  const checking = useRef<Promise<void> | null>(null);
  const checkRef = useRef(checkLatest);
  const controller = useRef(new AbortController());
  useEffect(() => {
    checkRef.current = checkLatest;
  });

  const check = useCallback(() => {
    if (!active.current || starting.current) return Promise.resolve();
    if (checking.current) return checking.current;
    setBusy(true);
    const request = (async () => {
      try {
        const next = await checkRef.current(controller.current.signal);
        if (live.current) {
          setStatus(next);
          setError(null);
        }
      } catch (cause) {
        if (live.current)
          setError(
            cause instanceof Error
              ? cause.message
              : "Couldn't check the connection.",
          );
      } finally {
        checking.current = null;
        if (live.current) setBusy(false);
      }
    })();
    checking.current = request;
    return request;
  }, []);

  useEffect(() => {
    live.current = true;
    controller.current = new AbortController();
    const focus = () => {
      void check();
    };
    const visible = () => {
      if (document.visibilityState === "visible") void check();
    };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visible);
    return () => {
      live.current = false;
      controller.current.abort();
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [check]);

  const begin = async (
    source: string | ((signal: AbortSignal) => Promise<string>),
  ) => {
    if (starting.current || checking.current) return;
    const tab = openSignInTab(typeof source === "string" ? source : "");
    starting.current = true;
    active.current = false;
    setBusy(true);
    setError(null);
    setFallbackUrl(null);
    setStatus("waiting");
    try {
      const url =
        typeof source === "string"
          ? source
          : await source(controller.current.signal);
      let opened = tab !== null && !tab.closed;
      if (tab && opened && typeof source !== "string") {
        try {
          tab.location.href = url;
        } catch {
          opened = false;
        }
      }
      active.current = true;
      if (live.current && !opened) setFallbackUrl(url);
    } catch (cause) {
      if (typeof source !== "string" && tab) {
        try {
          if (tab.location.href === "about:blank") tab.close();
        } catch {
          /* A provider tab must never be closed. */
        }
      }
      if (live.current) {
        setStatus("failed");
        setError(
          cause instanceof Error
            ? cause.message
            : "Couldn't connect. Try again.",
        );
      }
    } finally {
      starting.current = false;
      if (live.current) setBusy(false);
    }
  };

  return { status, error, fallbackUrl, busy, begin, check };
}
