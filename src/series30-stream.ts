/**
 * @module series30-stream
 *
 * The DoorKing Series-30 raw byte-stream protocol DoorKing32 speaks over "Network" (TCP, e.g. a 1830-185),
 * "RS-232 Direct", ESP32 Serial Bridge, and browser Web Serial links, checked byte-for-byte against DoorKing32.exe.c:
 *   session  FUN_004cdd60 (142869), timers FUN_004ce350, handshake FUN_004c9ed0 ('X'/'G'/'I'), FUN_004ca740 ('A'),
 *   FUN_004c9ac0 (config check), FUN_004c8a20 ('F' clock), FUN_004c8f80 (stamps / 'H'), FUN_004c8e60 ('E' abort),
 *   pulls FUN_004cd5e0/FUN_004cd190 ('B') and FUN_004cc440/FUN_004cad10 ('C'), send FUN_004cdc30/FUN_004cdaa0/
 *   FUN_004cd840/FUN_004cd700/FUN_004cd470/FUN_004cd060/FUN_004cc2b0 ('D'),
 *   relays FUN_004f2960/FUN_004f2680 ('K') and FUN_004f24a0/FUN_004f1c20/FUN_004f1f50 ('M'/'P'/'R'/'T').
 *
 * Platform-agnostic (Uint8Array and timers only; zero Node or DOM runtime imports).
 */

import {
  DEFAULT_CLEANUP_WRITE_TIMEOUT_MS,
  ProtocolError,
  checkAborted as assertNotAborted,
  concatBytes,
  hexByte as hex,
  normalizeAbortError,
  runProtocolSession,
  safeCall,
  sleepAbortable,
  withTimeout,
  type ByteStream,
  type StreamFactory,
} from './stream-utils.ts';

export type { ByteStream, StreamFactory };

/**
 * Timers, defaulting to DoorKing32's "RS232 Communications" registry defaults (FUN_004ce350) and the waits hard-coded in
 * the session functions. Tests shrink them.
 */
export interface Series30Timing {
  /** Pre-flush: Sleep(1000) then read whatever is waiting, until nothing comes (FUN_004cdd60). */
  preFlushMs: number;
  /** HandshakeTimer (0x1178): the wait between 'X' wake-ups and while collecting the 'G'/'A' replies. */
  handshakeMs: number;
  /** CommunicationTimer (0x117c): the poll interval for single-byte acks and the send's chunk pacing. */
  commMs: number;
  /** RetryTimeout (0x1174, 5 s): how long the handshake polls (RetryTimeout*1000/timer tries). */
  retryTimeoutMs: number;
  /** A pull gives up when nothing arrives for this long (10000/CommunicationTimer polls). */
  idleTimeoutMs: number;
  /** Relay calls: wait then drain after connecting (FUN_004f1ff0 Sleep(250)). */
  relayPreFlushMs: number;
  /** SetRelays: pause between the command letter and the 3 packed bytes (Sleep(50)). */
  relaySetDelayMs: number;
  /** Relay reply wait (TCP: 60 polls of 500 ms). */
  relayResponseMs: number;
  /** How long the 131,072-byte image takes on a 9600-baud board link (10 bits a byte): the least wait for the final 'X'. */
  sendWireMs: number;
  /** After the 'E' abort byte, before closing (FUN_004c8e60 Sleep(500)). */
  abortDelayMs: number;
  /** Upper bound for the best-effort 'E' abort write before closing. */
  cleanupWriteTimeoutMs?: number;
  /** SessionRetryLimit (3): connection attempts per session. */
  sessionRetries: number;
}

const S30_IMAGE_SIZE_BYTES = 0x20000;
export const DEFAULT_SERIES30_TIMING: Readonly<Series30Timing & { cleanupWriteTimeoutMs: number }> =
  Object.freeze({
    preFlushMs: 1000,
    handshakeMs: 100,
    commMs: 400,
    retryTimeoutMs: 5000,
    idleTimeoutMs: 10_000,
    relayPreFlushMs: 250,
    relaySetDelayMs: 50,
    relayResponseMs: 30_000,
    sendWireMs: Math.floor((S30_IMAGE_SIZE_BYTES * 10) / 9600) * 1000,
    abortDelayMs: 500,
    cleanupWriteTimeoutMs: DEFAULT_CLEANUP_WRITE_TIMEOUT_MS,
    sessionRetries: 3,
  });

export type Series30ErrorCode =
  'BOARD_CHANGED_OUT_OF_BAND' | 'ABORTED' | 'UNSUPPORTED_FIRMWARE_TAIL';

/**
 * A protocol failure; retryable = false for answers another attempt cannot change (wrong master code, wrong board, cancel).
 * code names a failure the caller acts on ('BOARD_CHANGED_OUT_OF_BAND', 'ABORTED', 'UNSUPPORTED_FIRMWARE_TAIL').
 */
export class Series30Error extends ProtocolError {
  declare readonly code?: Series30ErrorCode;
  constructor(message: string, retryable = true, code?: Series30ErrorCode, options?: ErrorOptions) {
    super(message, retryable, code !== undefined ? { ...options, code } : options);
    this.name = 'Series30Error';
  }
}

/** Command and reply bytes. */
export const S30 = Object.freeze({
  A: 0x41,
  B: 0x42,
  C: 0x43,
  D: 0x44,
  E: 0x45,
  F: 0x46,
  G: 0x47,
  H: 0x48,
  I: 0x49,
  K: 0x4b,
  M: 0x4d,
  O: 0x4f,
  P: 0x50,
  R: 0x52,
  T: 0x54,
  X: 0x58,
  /** @deprecated Removed in v2.0.0 */
  Y: 0x59,
  /** @deprecated Removed in v2.0.0 */
  Z: 0x5a,
});

/** The board image ('B' pull / 'D' send): names 64000, 0xFF gap 0x1380, phone 0x7580, cards 0x7d00 (FULLHTTP.BIN layout). */
export const S30_IMAGE_SIZE = S30_IMAGE_SIZE_BYTES;
export const S30_NAMES_LEN = 64000;
export const S30_GAP_LEN = 0x1380;
export const S30_PHONE_LEN = 0x7580;
/** The 'C' pull: TMP.BIN = rcv_out.bin (10000 x 10-byte ring + 6-byte trailer). */
export const S30_TRANSACTIONS_SIZE = 100_006;
/** The names header sent in four pieces (3 x 0x400 + 0x380) before the paced body. */
export const S30_HEADER_LEN = 0xf80;
const CHUNK = 0x400;
const STAMP1_OFFSET = 0x15;
const STAMP2_OFFSET = 0x19;
const DEFAULT_FIRMWARE_RANGE: readonly [number, number] = [0x1f, 0x32];
/** A 'G' reply that was not exactly 9 bytes is replaced by this "no board info" marker (FUN_004c9ed0). */
const NO_BOARD_INFO = 0x3b;
/** The send's completion status frame (FUN_004cc2b0): 22+ bytes with 0x16 at offset 16 (accepted like the final 'X'). */
const STATUS_FRAME_LEN = 22;
const STATUS_FRAME_MARK = 0x16;
export const RELAY_COUNT = 19;

/** What the handshake learned about the board. */
export interface Series30BoardInfo {
  /** The 9 'G' bytes (byte 0 = protocol level, 1..4 stamp 1, 5..8 stamp 2), or the 0x3b marker + zeros. */
  board: Uint8Array;
  /** The 12 'A' bytes (0..3 master/'AAAA', 4..6 memory end, 10 MemPLUS/APB, 11 firmware). */
  config: Uint8Array;
  /** 'G' answered with board info (protocol 0x50-0x59, which takes the master code by 'I'). */
  hasBoardInfo: boolean;
  /** Board's last download stamps (names.bin 0x15 / 0x19, Unix seconds little-endian); 0 without board info. */
  stamp1: number;
  stamp2: number;
  firmware: number;
  /** Directory capacity: (memory end - 0xF80) / 20 (FUN_004c9ac0). */
  capacity: number;
}

export interface Series30Options {
  masterCode: string;
  timing?: Partial<Series30Timing>;
  onStatus?: (line: string) => void;
  /** Optional 0-100 transfer progress callback. */
  onProgress?: (percent: number) => void;
  /** Optional cancellation signal; aborts cleanly and sends 'E' to the board. */
  signal?: AbortSignal;
  /** The time sent with 'F' (DoorKing32 sends the PC's local time). */
  now?: () => Date;
  /** Expected directory capacity; checked against the 'A' reply when given (FUN_004c9ac0 "*MEMORY SIZE ERROR*"). */
  expectedCapacity?: number;
  /** Firmware bytes ('A' reply byte 11) the gate's family accepts, inclusive; defaults to Series 30's 0x1f-0x32. */
  firmwareRange?: readonly [number, number];
}

const abortedError30 = (signal?: AbortSignal) =>
  new Series30Error(
    'Transfer aborted',
    false,
    'ABORTED',
    signal?.reason !== undefined ? { cause: signal.reason } : undefined,
  );
const checkAborted = (signal?: AbortSignal): void =>
  assertNotAborted(signal, () => abortedError30(signal));
const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  sleepAbortable(ms, signal, () => abortedError30(signal));

const timingOf = (timing?: Partial<Series30Timing>): Series30Timing => ({
  ...DEFAULT_SERIES30_TIMING,
  ...timing,
});
const polls = (totalMs: number, stepMs: number): number =>
  Math.max(1, Math.floor(totalMs / Math.max(1, stepMs)));
const one = (byte: number): Uint8Array => Uint8Array.of(byte);
const byteAt = (bytes: Uint8Array, index: number): number => bytes[index] ?? 0;
const u32le = (bytes: Uint8Array, at: number): number =>
  (byteAt(bytes, at) |
    (byteAt(bytes, at + 1) << 8) |
    (byteAt(bytes, at + 2) << 16) |
    (byteAt(bytes, at + 3) << 24)) >>>
  0;
const putU32le = (bytes: Uint8Array, at: number, value: number): void => {
  bytes[at] = value & 0xff;
  bytes[at + 1] = (value >>> 8) & 0xff;
  bytes[at + 2] = (value >>> 16) & 0xff;
  bytes[at + 3] = (value >>> 24) & 0xff;
};

const RELAY_CODES_RE = /^[012]{19}$/;

/**
 * The SetRelays command letter (DoorKing32 FUN_004f1c20): compares relays 11-18 and 3-10 of the current and desired
 * states. Both unchanged 'M', only 3-10 changed 'R', only 11-18 changed 'P', both changed 'T'.
 */
export function relayCommandLetter(current: string, desired: string): 'M' | 'P' | 'R' | 'T' {
  if (!RELAY_CODES_RE.test(current) || !RELAY_CODES_RE.test(desired)) {
    throw new Series30Error(
      `Relay states must be ${RELAY_COUNT} characters of '0', '1', or '2'`,
      false,
    );
  }
  const upperSame = current.slice(11, 19) === desired.slice(11, 19);
  const lowerSame = current.slice(3, 11) === desired.slice(3, 11);
  if (upperSame) return lowerSame ? 'M' : 'R';
  return lowerSame ? 'P' : 'T';
}

/** The master code as the four binary digit bytes 'I' sends (and a pre-0x50 board echoes in its 'A' reply). */
export function masterCodeBytes(code: string): Uint8Array {
  if (!/^\d{4}$/.test(code)) throw new Series30Error('Master code must be 4 digits', false);
  return Uint8Array.from([...code].map((digit) => digit.charCodeAt(0) - 0x30));
}

const bcd = (value: number): number => ((Math.floor(value / 10) % 10) << 4) | (value % 10);

/**
 * The six 'F' clock bytes (FUN_004c8a20): minute BCD, 12-hour BCD with flags (0x80 set, 0x20 = PM, 0x10 = tens digit;
 * midnight 0x92, noon 0xB2), day BCD, month BCD, weekday 1-7 (Sunday = 1), two-digit year BCD.
 */
export function encodeClock(date: Date): Uint8Array {
  const hour24 = date.getHours();
  const pm = hour24 >= 12;
  const hour12 = hour24 % 12 || 12;
  const hour = 0x80 | (pm ? 0x20 : 0) | (hour12 >= 10 ? 0x10 : 0) | (hour12 % 10);
  return Uint8Array.of(
    bcd(date.getMinutes()),
    hour,
    bcd(date.getDate()),
    bcd(date.getMonth() + 1),
    date.getDay() + 1,
    bcd(date.getFullYear() % 100),
  );
}

/** The SetRelays command byte (FUN_004f1c20, see relayCommandLetter): 'M', 'P', 'R' or 'T'. */
export function relayCommand(current: string, desired: string): number {
  return S30[relayCommandLetter(current, desired)];
}

/**
 * Packs 19 relay codes into the 3 wire bytes (FUN_004f1f50): byte 2 bits 0x20/0x40/0x80 = relays 0-2, byte 1 bits
 * 0x01..0x80 = relays 3-10, byte 0 bits 0x01..0x80 = relays 11-18; sent byte 0 first. Only '1' sets a bit.
 */
export function packRelays(codes: string): Uint8Array {
  if (codes.length !== RELAY_COUNT)
    throw new Series30Error(`Relay states must be ${RELAY_COUNT} characters`, false);
  const out = new Uint8Array(3);
  for (let relay = 0; relay < RELAY_COUNT; relay++) {
    if (codes[relay] !== '1') continue;
    if (relay < 3) {
      out[2] = byteAt(out, 2) | (0x20 << relay);
      continue;
    }
    if (relay < 11) {
      out[1] = byteAt(out, 1) | (1 << (relay - 3));
      continue;
    }
    out[0] = byteAt(out, 0) | (1 << (relay - 11));
  }
  return out;
}

/** Unpacks the 3 'K' reply bytes into 19 '0'/'1' relay codes (FUN_004f2680, the inverse of packRelays). */
export function unpackRelays(bytes: Uint8Array): string {
  if (bytes.length !== 3)
    throw new Series30Error(`Relay status must be 3 bytes (got ${bytes.length})`);
  const b0 = byteAt(bytes, 0);
  const b1 = byteAt(bytes, 1);
  const b2 = byteAt(bytes, 2);
  let codes = '';
  for (let relay = 0; relay < RELAY_COUNT; relay++) {
    const bit =
      relay < 3
        ? b2 & (0x20 << relay)
        : relay < 11
          ? b1 & (1 << (relay - 3))
          : b0 & (1 << (relay - 11));
    codes += bit ? '1' : '0';
  }
  return codes;
}

// Reads exactly count bytes, failing when nothing arrives for idleMs.
async function readExactly(
  stream: ByteStream,
  count: number,
  idleMs: number,
  signal?: AbortSignal,
  onBytes?: (total: number) => void,
): Promise<Uint8Array> {
  const out = new Uint8Array(count);
  let got = 0;
  while (got < count) {
    checkAborted(signal);
    const part = await stream.read(Math.min(CHUNK, count - got), idleMs, signal);
    checkAborted(signal);
    if (!part.length) {
      throw new Series30Error(
        `Timed out after ${got.toLocaleString('en-US')} of ${count.toLocaleString('en-US')} bytes`,
      );
    }
    const take = Math.min(part.length, count - got);
    out.set(part.subarray(0, take), got);
    got += take;
    onBytes?.(got);
  }
  return out;
}

// Pre-flush (FUN_004cdd60): read and drop whatever arrives until a quiet preFlushMs window.
async function preFlush(
  stream: ByteStream,
  t: Series30Timing,
  log: (line: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  for (let round = 0; round < 30; round++) {
    checkAborted(signal);
    const junk = await stream.read(CHUNK, t.preFlushMs, signal);
    checkAborted(signal);
    if (!junk.length) return;
    log(`Pre-flushed ${junk.length} bytes`);
  }
  throw new Series30Error('The gate link keeps sending data; it never went quiet');
}

// Wakes the board ('X' until the last byte read back is 'X', every handshakeMs for retryTimeoutMs) then sends cmd.
async function wakeAndSend(
  stream: ByteStream,
  cmd: number,
  t: Series30Timing,
  signal?: AbortSignal,
): Promise<void> {
  const tries = polls(t.retryTimeoutMs, t.handshakeMs);
  for (let i = 0; i <= tries; i++) {
    checkAborted(signal);
    await stream.write(one(S30.X), signal);
    const reply = await stream.read(CHUNK, t.handshakeMs, signal);
    checkAborted(signal);
    if (reply.length && byteAt(reply, reply.length - 1) === S30.X) {
      await stream.write(one(cmd), signal);
      return;
    }
  }
  throw new Series30Error(
    `The gate did not answer the wake-up X (before ${String.fromCharCode(cmd)})`,
  );
}

// Collects a 'G'/'A' reply: leading 'X' echoes are skipped; if `allowLeadingX` and the loop ends with
// 1..5 missing bytes after skipping at least that many `0x58`s (protocol byte plus the four bytes of stamp 1),
// restore them while keeping nine echoes plus a one-byte no-info reply (missing 8) as no board info.
async function collectReply(
  stream: ByteStream,
  want: number,
  t: Series30Timing,
  signal?: AbortSignal,
  allowLeadingX = false,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let skipping = true;
  let skippedX = 0;
  let got = 0;
  const deadline = performance.now() + t.retryTimeoutMs;
  const ceiling = polls(t.retryTimeoutMs, t.handshakeMs) + 1 + want * 4;
  for (let i = 0; i < ceiling && got < want && performance.now() <= deadline; i++) {
    checkAborted(signal);
    let part = await stream.read(CHUNK, t.handshakeMs, signal);
    checkAborted(signal);
    if (skipping) {
      const first = part.findIndex((byte) => byte !== S30.X);
      if (first < 0) {
        skippedX += part.length;
        continue;
      }
      skippedX += first;
      skipping = false;
      part = part.subarray(first);
    }
    parts.push(part);
    got += part.length;
  }
  const missing = want - got;
  if (allowLeadingX && missing >= 1 && missing <= 5 && skippedX >= missing) {
    parts.unshift(new Uint8Array(missing).fill(S30.X));
  }
  return concatBytes(parts);
}

// Polls (commMs) for the single-byte 'X' acknowledgement.
async function expectX(
  stream: ByteStream,
  t: Series30Timing,
  what: string,
  retryable = true,
  signal?: AbortSignal,
): Promise<void> {
  const tries = polls(t.retryTimeoutMs, t.commMs);
  for (let i = 0; i <= tries; i++) {
    checkAborted(signal);
    const reply = await stream.read(1, t.commMs, signal);
    checkAborted(signal);
    if (!reply.length) continue;
    const byte = byteAt(reply, 0);
    if (byte === S30.X) return;
    throw new Series30Error(`${what}: the gate answered ${hex(byte)} instead of X`, retryable);
  }
  throw new Series30Error(`Failed to receive the X for ${what}`);
}

/**
 * The session handshake after the pre-flush: 'X'/'G' board info, 'I' master code (boards 0x50-0x59), 'X'/'A' config,
 * config checks (FUN_004c9ac0), 'F' clock, then the stamp-level check (FUN_004c8f80).
 */
export async function handshake(
  stream: ByteStream,
  options: Series30Options,
): Promise<Series30BoardInfo> {
  const { signal } = options;
  try {
    const t = timingOf(options.timing);
    checkAborted(signal);
    const digits = masterCodeBytes(options.masterCode);
    await wakeAndSend(stream, S30.G, t, signal);
    const g = await collectReply(stream, 9, t, signal, true);
    const board = g.length === 9 ? g : Uint8Array.of(NO_BOARD_INFO, 0, 0, 0, 0, 0, 0, 0, 0);
    const protoLevel = byteAt(board, 0);
    const takesI = protoLevel >= 0x50 && protoLevel <= 0x59;
    if (takesI) {
      checkAborted(signal);
      await stream.write(concatBytes([one(S30.I), digits]), signal);
      await expectX(stream, t, "'I' send master code", false, signal);
    }
    await wakeAndSend(stream, S30.A, t, signal);
    const config = await collectReply(stream, 12, t, signal);
    if (config.length !== 12)
      throw new Series30Error(
        `The gate's configuration reply was ${config.length} bytes, expected 12`,
      );
    const echoed = protoLevel < 0x50 ? digits : Uint8Array.of(S30.A, S30.A, S30.A, S30.A);
    if (!echoed.every((byte, i) => byteAt(config, i) === byte))
      throw new Series30Error('The gate rejected the master code', false);
    const firmware = byteAt(config, 11);
    const [lo, hi] = options.firmwareRange ?? DEFAULT_FIRMWARE_RANGE;
    if (firmware < lo || firmware > hi) {
      throw new Series30Error(
        `The board in the field is not compatible (firmware ${hex(firmware)}; this gate needs ${hex(lo)}-${hex(hi)})`,
        false,
      );
    }
    const memEnd = (byteAt(config, 4) << 16) | (byteAt(config, 5) << 8) | byteAt(config, 6);
    const capacity = Math.floor((memEnd - S30_HEADER_LEN) / 20);
    if (options.expectedCapacity !== undefined && capacity !== options.expectedCapacity) {
      throw new Series30Error(
        `Memory size error: the board holds ${capacity} directory entries, expected ${options.expectedCapacity}`,
        false,
      );
    }
    checkAborted(signal);
    await stream.write(
      concatBytes([one(S30.F), encodeClock((options.now ?? (() => new Date()))())]),
      signal,
    );
    await expectX(stream, t, 'timestamp', true, signal);
    if (protoLevel !== NO_BOARD_INFO && (protoLevel < 0x3c || protoLevel > 0x59)) {
      throw new Series30Error(
        `The board in the field is not compatible (protocol ${hex(protoLevel)})`,
        false,
      );
    }
    const hasBoardInfo = protoLevel !== NO_BOARD_INFO;
    return {
      board,
      config,
      hasBoardInfo,
      firmware,
      capacity,
      stamp1: hasBoardInfo ? u32le(board, 1) : 0,
      stamp2: hasBoardInfo ? u32le(board, 5) : 0,
    };
  } catch (err) {
    throw normalizeAbortError(err, signal, abortedError30);
  }
}

// Abort (FUN_004c8e60): 'E' (bounded, ignoring abort signal), a pause, then close; errors are swallowed.
async function abortStream(stream: ByteStream, t: Series30Timing): Promise<void> {
  try {
    await withTimeout(
      stream.write(one(S30.E)),
      t.cleanupWriteTimeoutMs ?? DEFAULT_CLEANUP_WRITE_TIMEOUT_MS,
    );
    await sleep(t.abortDelayMs);
  } catch {
    /* link already gone or cleanup write timed out */
  } finally {
    await stream.close().catch(() => {});
  }
}

// Runs one session with retries: each attempt connects, pre-flushes, shakes hands and runs body.
async function runSession<T>(
  connect: StreamFactory,
  options: Series30Options,
  body: (stream: ByteStream, info: Series30BoardInfo, t: Series30Timing) => Promise<T>,
): Promise<T> {
  const t = timingOf(options.timing);
  const log = (line: string) => safeCall(options.onStatus, line);
  const { signal } = options;
  checkAborted(signal);
  masterCodeBytes(options.masterCode);
  return runProtocolSession<ByteStream, T>({
    sessionRetries: t.sessionRetries,
    signal,
    onStatus: options.onStatus,
    makeAbortError: abortedError30,
    open: (s) => connect(s),
    run: async (stream) => {
      await preFlush(stream, t, log, signal);
      const info = await handshake(stream, { ...options, timing: t });
      const maskedConfig =
        info.config.length >= 4
          ? `** ** ** ** ${[...info.config.subarray(4)].map(hex).join(' ')}`.trim()
          : [...info.config].map(() => '**').join(' ');
      log(`Board ${[...info.board].map(hex).join(' ')}; config ${maskedConfig}`);
      return body(stream, info, t);
    },
    closeSuccess: (stream) => stream.close(),
    closeError: (stream) => abortStream(stream, t),
  });
}

/** Pulls the whole board image ('B', 131,072 bytes, then 'X'). */
export async function pullResidentsImage(
  connect: StreamFactory,
  options: Series30Options,
): Promise<Uint8Array> {
  const log = (line: string) => safeCall(options.onStatus, line);
  return runSession(connect, options, async (stream, _info, t) => {
    checkAborted(options.signal);
    await stream.write(one(S30.B), options.signal);
    log('Receiving the board image');
    let step = 0;
    const image = await readExactly(
      stream,
      S30_IMAGE_SIZE,
      t.idleTimeoutMs,
      options.signal,
      (total) => {
        safeCall(options.onProgress, Math.min(100, Math.round((total / S30_IMAGE_SIZE) * 100)));
        if (total >= (step + 1) * 32_768) {
          step = Math.floor(total / 32_768);
          log(`Received ${total.toLocaleString('en-US')} bytes`);
        }
      },
    );
    await stream.write(one(S30.X), options.signal);
    return image;
  });
}

/** Pulls the transaction buffer ('C', 100,006 bytes TMP.BIN = rcv_out.bin, then 'X'). */
export async function pullTransactionsImage(
  connect: StreamFactory,
  options: Series30Options,
): Promise<Uint8Array> {
  const log = (line: string) => safeCall(options.onStatus, line);
  return runSession(connect, options, async (stream, _info, t) => {
    checkAborted(options.signal);
    await stream.write(one(S30.C), options.signal);
    log('Receiving transactions');
    let step = 0;
    const data = await readExactly(
      stream,
      S30_TRANSACTIONS_SIZE,
      t.idleTimeoutMs,
      options.signal,
      (total) => {
        safeCall(
          options.onProgress,
          Math.min(100, Math.round((total / S30_TRANSACTIONS_SIZE) * 100)),
        );
        if (total >= (step + 1) * 25_000) {
          step = Math.floor(total / 25_000);
          log(`Received ${total.toLocaleString('en-US')} bytes`);
        }
      },
    );
    await stream.write(one(S30.X), options.signal);
    return data;
  });
}

export interface Series30SendOptions extends Series30Options {
  /** Download stamp 1 (Unix seconds) written at names 0x15; defaults to the time the send starts. */
  stamp1?: number;
  /**
   * The download stamps the board should still report (those of the last pull); a board that reports others was
   * programmed elsewhere and is not overwritten. null or absent skips the check.
   */
  expectedStamps?: { stamp1: number; stamp2: number } | null;
  /** Invoked once when the send begins writing the 'D' command and image body (after handshake & stamp checks). */
  onBodyStart?: () => void;
}

const BOARD_CHANGED_OUT_OF_BAND: Series30ErrorCode = 'BOARD_CHANGED_OUT_OF_BAND';

const isBlankStampPair = (stamp1: number, stamp2: number): boolean =>
  (stamp1 === 0 && stamp2 === 0) || (stamp1 === 0xffffffff && stamp2 === 0xffffffff);

// Throws BOARD_CHANGED_OUT_OF_BAND when the board reports download stamps other than the expected ones.
function checkExpectedStamps(
  info: Series30BoardInfo,
  expected: { stamp1: number; stamp2: number } | null | undefined,
): void {
  if (!expected || !info.hasBoardInfo || isBlankStampPair(info.stamp1, info.stamp2)) return;
  if (info.stamp1 === expected.stamp1 && info.stamp2 === expected.stamp2) return;
  throw new Series30Error(
    'This system was programmed from another PC since the last pull. Pull residents first, or send again and choose to overwrite.',
    false,
    BOARD_CHANGED_OUT_OF_BAND,
  );
}

/** What a send did: 'sent' (all data and the final 'X'), or 'resumed' (a retry found the data already there and sent 'H'). */
export interface Series30SendResult {
  outcome: 'sent' | 'resumed';
  stamp1: number;
  stamp2: number;
  firmware: number;
}

/**
 * Byte ranges in `names.bin` ignored during post-send verification:
 * `[0x15, 0x1D)` (download stamps 1 and 2 written on the wire) and, on firmware `!== 0x32`, `[0xC00, 0xF80)`
 * (required to be all `0xFF` before send; older firmware does not store header data there).
 * Pass to `verifySend(..., { ignore: series30VerifyIgnore(firmware) })` so check-pull verification ignores only those ranges.
 */
export function series30VerifyIgnore(firmware?: number): Record<string, Array<[number, number]>> {
  return {
    'names.bin': [
      [STAMP1_OFFSET, STAMP2_OFFSET + 4],
      ...(firmware !== 0x32 ? [[3 * CHUNK, S30_HEADER_LEN] as [number, number]] : []),
    ],
  };
}

/**
 * Sends the whole board image ('D'), as DoorKing32: header piece 0 with stamp 1 at 0x15 and stamp 2 (now) at 0x19,
 * pieces 1-2, piece 3 (image 0xC00-0xF80; refused with `UNSUPPORTED_FIRMWARE_TAIL` before 'D' if any byte is non-0xFF
 * on firmware !== 0x32), then the names body, 0xFF pad (4992), phone and cards in 1 KB chunks paced at
 * CommunicationTimer, each preceded by an 'E' check; then waits for the final 'X'.
 * A retry after a complete transmission whose stamps the board already reports sends 'H' instead (FUN_004c8f80).
 * Before the first 'D', a board whose download stamps differ from options.expectedStamps is refused with
 * `BOARD_CHANGED_OUT_OF_BAND`, and a non-0x32 board whose image carries non-0xFF bytes in `[0xC00, 0xF80)` is refused
 * with `UNSUPPORTED_FIRMWARE_TAIL`.
 */
export async function sendResidentsImage(
  connect: StreamFactory,
  image: Uint8Array,
  options: Series30SendOptions,
): Promise<Series30SendResult> {
  if (image.length !== S30_IMAGE_SIZE)
    throw new Series30Error(
      `A send needs a ${S30_IMAGE_SIZE}-byte image (got ${image.length})`,
      false,
    );
  const log = (line: string) => safeCall(options.onStatus, line);
  const { signal } = options;
  const nowSeconds = () => Math.floor((options.now ?? (() => new Date()))().getTime() / 1000);
  const stamp1 = options.stamp1 ?? nowSeconds();
  let transmitted: { stamp2: number } | null = null;
  let wroteD = false;
  return runSession<Series30SendResult>(connect, options, async (stream, info, t) => {
    checkAborted(signal);
    if (
      transmitted &&
      info.hasBoardInfo &&
      info.stamp1 === stamp1 &&
      info.stamp2 === transmitted.stamp2
    ) {
      await stream.write(one(S30.H), signal);
      await sleep(t.commMs, signal);
      log('The gate already holds this send');
      safeCall(options.onProgress, 100);
      return {
        outcome: 'resumed' as const,
        stamp1,
        stamp2: transmitted.stamp2,
        firmware: info.firmware,
      };
    }
    // After this send's first 'D' the board may report the stamps that attempt wrote in header piece 0.
    if (!wroteD) checkExpectedStamps(info, options.expectedStamps);
    if (info.firmware !== 0x32) {
      const imageTail = image.subarray(3 * CHUNK, S30_HEADER_LEN);
      if (imageTail.some((byte) => byte !== 0xff)) {
        throw new Series30Error(
          `Board firmware ${hex(info.firmware)} cannot store header data at 0xC00–0xF80.`,
          false,
          'UNSUPPORTED_FIRMWARE_TAIL',
        );
      }
    }
    const stamp2 = nowSeconds();
    const firstD = !wroteD;
    await stream.write(one(S30.D), signal);
    wroteD = true;
    if (firstD) options.onBodyStart?.();
    const header = image.slice(0, CHUNK);
    putU32le(header, STAMP1_OFFSET, stamp1);
    putU32le(header, STAMP2_OFFSET, stamp2);
    let sentBytes = 0;
    for (const piece of [
      header,
      image.subarray(CHUNK, 2 * CHUNK),
      image.subarray(2 * CHUNK, 3 * CHUNK),
      image.subarray(3 * CHUNK, S30_HEADER_LEN),
    ]) {
      checkAborted(signal);
      await stream.write(piece, signal);
      sentBytes += piece.length;
      safeCall(options.onProgress, Math.min(99, Math.round((sentBytes / S30_IMAGE_SIZE) * 100)));
      await sleep(t.commMs, signal);
    }
    const started = performance.now();
    const phoneStart = S30_NAMES_LEN + S30_GAP_LEN;
    const sections: [string, Uint8Array][] = [
      ['names', image.subarray(S30_HEADER_LEN, S30_NAMES_LEN)],
      ['pad', new Uint8Array(S30_GAP_LEN).fill(0xff)],
      ['phone', image.subarray(phoneStart, phoneStart + S30_PHONE_LEN)],
      ['cards', image.subarray(phoneStart + S30_PHONE_LEN, S30_IMAGE_SIZE)],
    ];
    for (const [name, data] of sections) {
      for (let at = 0; at < data.length; at += CHUNK) {
        checkAborted(signal);
        const check = await stream.read(CHUNK, 0, signal);
        if (check.includes(S30.E))
          throw new Series30Error(`The gate aborted the send (E) during ${name}`);
        const sentAt = performance.now();
        const slice = data.subarray(at, Math.min(at + CHUNK, data.length));
        await stream.write(slice, signal);
        sentBytes += slice.length;
        safeCall(options.onProgress, Math.min(99, Math.round((sentBytes / S30_IMAGE_SIZE) * 100)));
        await sleep(Math.max(10, t.commMs - (performance.now() - sentAt)), signal);
      }
      log(`Sent ${name}`);
    }
    transmitted = { stamp2 };
    const budgetMs = Math.max(
      t.retryTimeoutMs,
      t.sendWireMs + t.retryTimeoutMs - (performance.now() - started),
    );
    const deadline = performance.now() + budgetMs;
    let reply: Uint8Array = new Uint8Array(0);
    while (performance.now() <= deadline) {
      checkAborted(signal);
      const part = await stream.read(CHUNK, t.commMs, signal);
      checkAborted(signal);
      if (!part.length) continue;
      reply = concatBytes([reply, part]);
      if (
        byteAt(reply, 0) === S30.X ||
        (reply.length >= STATUS_FRAME_LEN && byteAt(reply, 16) === STATUS_FRAME_MARK)
      ) {
        safeCall(options.onProgress, 100);
        return { outcome: 'sent' as const, stamp1, stamp2, firmware: info.firmware };
      }
      if (
        byteAt(reply, 0) === S30.E ||
        (reply.length >= STATUS_FRAME_LEN && reply.includes(S30.E))
      ) {
        throw new Series30Error('The gate reported an error (E) after the send');
      }
      if (reply.length > CHUNK) reply = reply.subarray(reply.length - STATUS_FRAME_LEN);
    }
    throw new Series30Error('Failed to receive the final X');
  });
}

/** Relay call options (no master code or handshake: DoorKing32 connects, drains and sends the command). */
export interface Series30RelayOptions {
  timing?: Partial<Series30Timing>;
  onStatus?: (line: string) => void;
  /** setRelayCodes only: fires right before the command letter is written. A later abort no longer skips the packed bytes, provided ByteStream.write() itself does not reject on abort. */
  onDispatched?: () => void;
  signal?: AbortSignal;
}

async function relayCall<T>(
  connect: StreamFactory,
  options: Series30RelayOptions,
  body: (stream: ByteStream, t: Series30Timing) => Promise<T>,
): Promise<T> {
  checkAborted(options.signal);
  const t = timingOf(options.timing);
  let stream: ByteStream | null = null;
  try {
    stream = await connect(options.signal);
    await stream.drain(t.relayPreFlushMs);
    checkAborted(options.signal);
    const value = await body(stream, t);
    try {
      await stream.close();
    } catch {
      /* best-effort post-relay close */
    }
    return value;
  } catch (err) {
    // Read the abort state before cleanup: a later cancel must not hide this error.
    const failure = normalizeAbortError(err, options.signal, abortedError30);
    if (stream !== null) {
      try {
        await stream.close();
      } catch {
        /* best-effort cleanup */
      }
    }
    safeCall(options.onStatus, `Error: ${failure.message}`);
    throw failure;
  }
}

/** GetRelays ('K'): 3 packed bytes, unpacked to 19 '0'/'1' codes. */
export async function getRelayCodes(
  connect: StreamFactory,
  options: Series30RelayOptions = {},
): Promise<string> {
  return relayCall(connect, options, async (stream, t) => {
    await stream.write(one(S30.K), options.signal);
    return unpackRelays(await readExactly(stream, 3, t.relayResponseMs, options.signal));
  });
}

/** SetRelays: command letter ('M'/'P'/'R'/'T' from current vs desired), 50 ms, 3 packed bytes; expects 'O'. '2' (unknown) is sent as off. */
export async function setRelayCodes(
  connect: StreamFactory,
  current: string,
  desired: string,
  options: Series30RelayOptions = {},
): Promise<{ command: string; codes: string }> {
  const codes = desired.replaceAll('2', '0');
  const command = relayCommand(current, desired);
  const packed = packRelays(codes);
  return relayCall(connect, options, async (stream, t) => {
    checkAborted(options.signal);
    options.onDispatched?.();
    await stream.write(one(command));
    await sleep(t.relaySetDelayMs);
    await stream.write(packed);
    const reply = await stream.read(1, t.relayResponseMs);
    checkAborted(options.signal);
    if (!reply.length) throw new Series30Error('Relay response was not received');
    const byte = byteAt(reply, 0);
    if (byte !== S30.O) throw new Series30Error(`Unrecognized relay response ${hex(byte)}`);
    return { command: String.fromCharCode(command), codes };
  });
}
