/**
 * @module stream-utils
 *
 * Shared low-level primitives for DoorKing serial stream protocols (`series30-stream`, `series1812-stream`).
 * Platform-agnostic (Uint8Array and timers only; zero Node imports).
 */

/** Formats a single byte as `0xNN`. */
export const hexByte = (byte: number): string => `0x${byte.toString(16).padStart(2, '0')}`;

/** Throws the error produced by `makeError` if `signal` is already aborted. */
export function checkAborted(signal: AbortSignal | undefined, makeError: () => Error): void {
  if (signal?.aborted) throw makeError();
}

/** ES2023-safe abortable delay that rejects with `makeError()` when `signal` aborts. */
export function sleepAbortable(
  ms: number,
  signal: AbortSignal | undefined,
  makeError: () => Error,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(makeError());
  const delay = Math.max(0, ms);
  if (!signal)
    return new Promise((resolve) => {
      setTimeout(resolve, delay);
    });
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delay);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Concatenates an array of byte chunks into one contiguous `Uint8Array`. */
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
