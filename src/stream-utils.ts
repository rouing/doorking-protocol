/**
 * @module stream-utils
 *
 * Shared low-level primitives for DoorKing serial stream protocols (`series30-stream`, `series1812-stream`).
 * Platform-agnostic (Uint8Array and timers only; zero Node imports).
 */

/** Default bound for best-effort wire abort/disconnect writes during cleanup. */
export const DEFAULT_CLEANUP_WRITE_TIMEOUT_MS = 2_000;

export type ProtocolErrorCode = 'ABORTED' | 'BOARD_CHANGED_OUT_OF_BAND' | (string & {});

/** Shared protocol error base class carrying retryability, optional machine code, and error cause. */
export class ProtocolError extends Error {
  readonly retryable: boolean;
  readonly code?: ProtocolErrorCode;
  constructor(
    message: string,
    retryable: boolean,
    options?: ErrorOptions & { code?: ProtocolErrorCode },
  ) {
    super(message, options);
    this.name = 'ProtocolError';
    this.retryable = retryable;
    if (options?.code !== undefined) this.code = options.code;
  }
}

/** A raw duplex byte link to the gate (TCP socket, serial port, Web Serial port, or a test double). */
export interface ByteStream {
  /** Resolves with 1..maxBytes bytes as soon as any are available, or an empty array after timeoutMs (0 = only what is buffered). */
  read(maxBytes: number, timeoutMs: number, signal?: AbortSignal): Promise<Uint8Array>;
  write(data: Uint8Array, signal?: AbortSignal): Promise<void>;
  /** Waits durationMs, then discards everything received so far. */
  drain(durationMs: number): Promise<void>;
  close(): Promise<void>;
}

/** Opens a fresh link (each session attempt uses its own, as DoorKing32 does). */
export type StreamFactory = (signal?: AbortSignal) => Promise<ByteStream>;

/** Normalizes any thrown value to an `Error` instance without throwing or losing `cause` / numeric `status`. */
export function toError(err: unknown): Error {
  if (err instanceof Error) return err;
  let message = 'Non-error rejection';
  let status: number | undefined;
  if (err !== null && typeof err === 'object') {
    try {
      if ('message' in err && typeof err.message === 'string' && err.message.length > 0) {
        message = err.message;
      }
    } catch {
      /* keep fallback message */
    }
    try {
      if ('status' in err && typeof err.status === 'number') status = err.status;
    } catch {
      /* ignore throwing status getter */
    }
  }
  if (message === 'Non-error rejection') {
    try {
      message = String(err);
    } catch {
      /* e.g. Object.create(null) */
    }
  }
  const normalized = new Error(message, { cause: err });
  return status !== undefined ? Object.assign(normalized, { status }) : normalized;
}

/** Invokes an observer callback without allowing failures to skip cleanup, mask errors, or trigger retries. */
export function safeCall<T>(observer: ((value: T) => void) | undefined, value: T): void {
  if (!observer) return;
  try {
    observer(value);
  } catch {
    /* observer errors must not break protocol cleanup or error propagation */
  }
}

/** Normalizes any rejection caught while `signal` is aborted into the family ABORTED error. */
export function normalizeAbortError(
  err: unknown,
  signal: AbortSignal | undefined,
  makeAbortError: (signal?: AbortSignal) => Error,
): Error {
  if (signal?.aborted) return makeAbortError(signal);
  return toError(err);
}

/** Decides whether a failed session attempt should be retried (preserves v1.3.0 numeric status rules). */
function isRetryableError(err: Error): boolean {
  if (err instanceof ProtocolError && !err.retryable) return false;
  // @deprecated Removed in v2.0.0 — legacy HTTP status sniffing for v1.x consumers not yet throwing ProtocolError.
  if ('status' in err && typeof err.status === 'number') return err.status === 502;
  return true;
}

/** Awaits `promise` up to `timeoutMs`, always clearing the timer handle. */
export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  const limit = Math.max(0, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Operation timed out after ${limit} ms`));
        }, limit);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export interface ProtocolSessionHooks<TSession, TResult> {
  sessionRetries: number;
  signal?: AbortSignal;
  onStatus?: (line: string) => void;
  open: (signal?: AbortSignal) => Promise<TSession>;
  run: (session: TSession) => Promise<TResult>;
  closeSuccess: (session: TSession) => Promise<void>;
  closeError: (session: TSession) => Promise<void>;
  makeAbortError: (signal?: AbortSignal) => Error;
}

/** Runs a retryable protocol session with guaranteed cleanup-before-onStatus and non-Error normalization. */
export async function runProtocolSession<TSession, TResult>(
  hooks: ProtocolSessionHooks<TSession, TResult>,
): Promise<TResult> {
  const { signal, onStatus } = hooks;
  const maxAttempts = Math.max(1, hooks.sessionRetries);

  let lastError: Error = new ProtocolError('No session attempt was made', true);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let session: TSession | null = null;
    let streamClosed = false;
    try {
      checkAborted(signal, () => hooks.makeAbortError(signal));
      if (attempt > 1) {
        safeCall(onStatus, `Retrying (attempt ${attempt} of ${hooks.sessionRetries})`);
      }
      session = await hooks.open(signal);
      const result = await hooks.run(session);
      streamClosed = true;
      try {
        await hooks.closeSuccess(session);
      } catch {
        /* best-effort post-transfer close */
      }
      return result;
    } catch (err) {
      // Read the abort state before cleanup: a later cancel must not hide this error.
      lastError = normalizeAbortError(err, signal, hooks.makeAbortError);
      if (session !== null && !streamClosed) {
        try {
          await hooks.closeError(session);
        } catch {
          /* best-effort cleanup */
        }
      }
      safeCall(onStatus, `Error: ${lastError.message}`);
      if (signal?.aborted || !isRetryableError(lastError)) break;
    }
  }
  throw lastError;
}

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
