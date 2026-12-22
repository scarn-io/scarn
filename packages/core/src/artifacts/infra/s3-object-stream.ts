import type { ObjectByteRange } from "@scarn/core/artifacts/object-store";

/**
 * Rejects with the signal's reason once it aborts. The SDK only honours its
 * `abortSignal` until response headers arrive, so streaming the body is
 * raced against it separately.
 */
export const untilAborted = <T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> => {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(signal.reason as Error);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason as Error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
};

/**
 * Errors (and cancels) `stream` once `signal` aborts, so a client that goes
 * away mid-download stops the S3 read too.
 */
export const abortableStream = (
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal | undefined,
): ReadableStream<Uint8Array> => {
  if (!signal) return stream;
  const reader = stream.getReader();
  let onAbort: (() => void) | null = null;
  const detach = () => {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      onAbort = () => {
        controller.error(signal.reason);
        void reader.cancel(signal.reason);
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    },
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) {
          detach();
          controller.close();
        } else {
          controller.enqueue(chunk.value);
        }
      } catch (error) {
        detach();
        controller.error(error);
      }
    },
    async cancel(reason) {
      detach();
      await reader.cancel(reason);
    },
  });
};

const CONTENT_RANGE_PATTERN = /^bytes (\d+)-(\d+)\/(\d+)$/;

/** Parses S3's `Content-Range: bytes <start>-<end>/<total>`. */
export const parseS3ContentRange = (
  header: string | undefined,
): { start: number; end: number; total: number } | null => {
  const match = header ? CONTENT_RANGE_PATTERN.exec(header) : null;
  if (!match) return null;
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: Number(match[3]),
  };
};

export const rangeHeaderValue = (range: ObjectByteRange): string =>
  `bytes=${String(range.start)}-${range.end === undefined ? "" : String(range.end)}`;

export const singleChunkStream = (
  body: Uint8Array,
): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(body);
      controller.close();
    },
  });
