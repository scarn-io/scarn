"use client";

import { useEffect, useState } from "react";
import { TEXT_PREVIEW_MAX_BYTES } from "./artifact-preview-type";

export type TextPreviewState =
  | { status: "loading" }
  | { status: "loaded"; text: string }
  | { status: "too-large" }
  | { status: "error" };

/**
 * Fetches a file's text from its presigned URL for an inline preview. The
 * object store's CORS rules allow GETs from the app's origin. Bodies over
 * `TEXT_PREVIEW_MAX_BYTES` are not shown.
 */
export function useTextPreview(url: string | null): TextPreviewState {
  const [state, setState] = useState<TextPreviewState>({ status: "loading" });

  useEffect(() => {
    if (url === null) return;
    let cancelled = false;
    setState({ status: "loading" });
    const load = async (): Promise<TextPreviewState> => {
      const response = await fetch(url);
      if (!response.ok) return { status: "error" };
      const declared = Number(response.headers.get("content-length"));
      if (declared > TEXT_PREVIEW_MAX_BYTES) return { status: "too-large" };
      const blob = await response.blob();
      if (blob.size > TEXT_PREVIEW_MAX_BYTES) return { status: "too-large" };
      return { status: "loaded", text: await blob.text() };
    };
    void load()
      .catch((): TextPreviewState => ({ status: "error" }))
      .then((next) => {
        if (!cancelled) setState(next);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return state;
}
