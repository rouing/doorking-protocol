// Series-30 raw byte-stream protocol against an in-memory simulated board.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  S30,
  S30_IMAGE_SIZE,
  S30_TRANSACTIONS_SIZE,
  Series30Error,
  encodeClock,
  getRelayCodes,
  handshake,
  masterCodeBytes,
  packRelays,
  pullResidentsImage,
  pullTransactionsImage,
  relayCommand,
  relayCommandLetter,
  sendResidentsImage,
  series30VerifyIgnore,
  setRelayCodes,
  unpackRelays,
  type ByteStream,
  type Series30Timing,
} from '../src/series30-stream.ts';
import { ProtocolError } from '../src/stream-utils.ts';

const FAST: Partial<Series30Timing> = {
  preFlushMs: 1,
  handshakeMs: 1,
  commMs: 1,
  retryTimeoutMs: 20,
  idleTimeoutMs: 20,
  relayPreFlushMs: 1,
  relaySetDelayMs: 1,
  relayResponseMs: 20,
  sendWireMs: 1,
  abortDelayMs: 1,
  sessionRetries: 3,
};

const pattern = (size: number, seed: number): Uint8Array =>
  Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed * 7 + (i >> 8)) & 0xff);
const sendPattern = (seed: number): Uint8Array => {
  const bytes = pattern(S30_IMAGE_SIZE, seed);
  bytes.fill(0xff, 0xc00, 0xf80);
  return bytes;
};
const u32 = (bytes: Uint8Array, at: number): number =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);

/** A Series-30 board: answers each host write per the DoorKing32 wire protocol and records everything. */
class SimBoard {
  protocol = 0x50;
  masterCode = '1234';
  firmware = 0x31;
  memoryEnd = 0xf80 + 20 * 3000;
  stamp1 = 0;
  stamp2 = 0;
  image = pattern(S30_IMAGE_SIZE, 1);
  transactions = pattern(S30_TRANSACTIONS_SIZE, 2);
  relays = '0'.repeat(19);
  /** Send 'E' once this many 'D' payload bytes arrived (once). */
  abortSendAt: number | null = null;
  /** Take the whole 'D' payload but stay silent instead of the final 'X' (once). */
  dropFinalX = false;
  /** Never answer the wake-up 'X'. */
  silent = false;
  /** Answer the final 'X' (or finalReply) this long after the last payload byte. */
  finalDelayMs = 0;
  /** Instead of the final 'X', answer these bytes (once). */
  finalReply: number[] | null = null;
  /** Hand out at most this many bytes per read (a slow RS-232 link). */
  readLimit = Infinity;
  /** With abortSendAt, prefix the 'E' with these bytes (E not first in the chunk). */
  abortPrefix: number[] = [];
  /** Answer 'G' with one byte instead of nine (no board info); the 'A' reply then echoes the master code. */
  noBoardInfo = false;
  /** Report the stamps of header piece 0 as soon as it arrives, even when the send is aborted later. */
  takesHeaderStamps = false;
  connects = 0;
  /** Every byte the host wrote, per connection. */
  wire: number[][] = [];
  clock: number[] = [];
  received: Uint8Array | null = null;

  connect = (): Promise<ByteStream> => {
    this.connects++;
    const log: number[] = [];
    this.wire.push(log);
    let inbox: number[] = [];
    let inboxHead = 0;
    let mode:
      | { kind: 'idle' }
      | { kind: 'collect'; cmd: number; need: number; got: number[] }
      | { kind: 'recv'; got: number } = { kind: 'idle' };
    let payload = new Uint8Array(S30_IMAGE_SIZE);
    const push = (...bytes: number[]) => {
      for (const byte of bytes) inbox.push(byte);
    };
    const onByte = (byte: number) => {
      if (mode.kind === 'collect') {
        mode.got.push(byte);
        if (mode.got.length < mode.need) return;
        const { cmd, got } = mode;
        mode = { kind: 'idle' };
        if (cmd === S30.I) push(S30.X);
        else if (cmd === S30.F) {
          this.clock = got;
          push(S30.X);
        } else {
          this.relays = unpackRelays(Uint8Array.from(got));
          push(S30.O);
        }
        return;
      }
      if (mode.kind === 'recv') {
        payload[mode.got++] = byte;
        if (this.takesHeaderStamps && mode.got === 0x1d) {
          this.stamp1 = u32(payload, 0x15);
          this.stamp2 = u32(payload, 0x19);
        }
        if (this.abortSendAt !== null && mode.got === this.abortSendAt) {
          this.abortSendAt = null;
          push(...this.abortPrefix, S30.E);
        }
        if (mode.got < S30_IMAGE_SIZE) return;
        mode = { kind: 'idle' };
        this.received = payload;
        this.stamp1 = u32(payload, 0x15);
        this.stamp2 = u32(payload, 0x19);
        const reply = this.finalReply ?? [S30.X];
        this.finalReply = null;
        if (this.dropFinalX) this.dropFinalX = false;
        else if (this.finalDelayMs) setTimeout(() => push(...reply), this.finalDelayMs);
        else push(...reply);
        return;
      }
      switch (byte) {
        case S30.X:
          if (!this.silent) push(S30.X);
          break;
        case S30.G: {
          if (this.noBoardInfo) {
            push(this.protocol);
            break;
          }
          const g = new Uint8Array(9);
          g[0] = this.protocol;
          new DataView(g.buffer).setUint32(1, this.stamp1, true);
          new DataView(g.buffer).setUint32(5, this.stamp2, true);
          push(...g);
          break;
        }
        case S30.I:
          mode = { kind: 'collect', cmd: S30.I, need: 4, got: [] };
          break;
        case S30.A: {
          const echoesCode = this.noBoardInfo || this.protocol < 0x50;
          const ok = echoesCode
            ? [...masterCodeBytes(this.masterCode)]
            : [S30.A, S30.A, S30.A, S30.A];
          const sentCode = this.lastCode;
          const head = echoesCode || sentCode === this.masterCode ? ok : [9, 9, 9, 9];
          push(
            ...head,
            (this.memoryEnd >> 16) & 0xff,
            (this.memoryEnd >> 8) & 0xff,
            this.memoryEnd & 0xff,
            0,
            0,
            0,
            0,
            this.firmware,
          );
          break;
        }
        case S30.F:
          mode = { kind: 'collect', cmd: S30.F, need: 6, got: [] };
          break;
        case S30.B:
          for (const byte of this.image) inbox.push(byte);
          break;
        case S30.C:
          for (const byte of this.transactions) inbox.push(byte);
          break;
        case S30.D:
          payload = new Uint8Array(S30_IMAGE_SIZE);
          mode = { kind: 'recv', got: 0 };
          break;
        case S30.K:
          push(...packRelays(this.relays));
          break;
        case S30.M:
        case S30.P:
        case S30.R:
        case S30.T:
          mode = { kind: 'collect', cmd: byte, need: 3, got: [] };
          break;
        case S30.Y:
          push(S30.Z);
          break;
        default:
          break;
      }
    };
    return Promise.resolve({
      read: async (count, ms) => {
        if (inboxHead >= inbox.length && ms > 0)
          await new Promise((resolve) => {
            setTimeout(resolve, ms);
          });
        const avail = inbox.length - inboxHead;
        const take = Math.min(avail, count, this.readLimit);
        const out = Uint8Array.from(inbox.slice(inboxHead, inboxHead + take));
        inboxHead += take;
        if (inboxHead >= inbox.length) {
          inbox = [];
          inboxHead = 0;
        }
        await Promise.resolve();
        return out;
      },
      write: (data) => {
        log.push(...data);
        if (data[0] === S30.I && data.length === 5) this.lastCode = [...data.subarray(1)].join('');
        for (const byte of data) onByte(byte);
        return Promise.resolve();
      },
      drain: () => {
        inbox = [];
        inboxHead = 0;
        return Promise.resolve();
      },
      close: () => Promise.resolve(),
    });
  };

  lastCode = '';
}

/** The command letters the host sent outside bulk payloads (handshake/command trace). */
const commands = (bytes: number[]): string =>
  bytes
    .filter((b) => b >= 0x41 && b <= 0x5a)
    .map((b) => String.fromCharCode(b))
    .join('');

test('encodeClock: minute, 12-hour BCD with 0x80 / PM 0x20 / tens 0x10 flags, day, month, weekday (Sunday 1), year', () => {
  assert.deepEqual(
    [...encodeClock(new Date(2026, 11, 6, 0, 5))],
    [0x05, 0x92, 0x06, 0x12, 1, 0x26],
  );
  assert.equal(encodeClock(new Date(2026, 0, 1, 12, 0))[1], 0xb2);
  assert.equal(encodeClock(new Date(2026, 0, 1, 21, 7))[1], 0xa9);
  assert.equal(encodeClock(new Date(2026, 0, 1, 10, 59))[1], 0x90);
  assert.deepEqual(
    [...encodeClock(new Date(2025, 8, 30, 23, 45))],
    [0x45, 0xb1, 0x30, 0x09, 3, 0x25],
  );
});

test('relay packing: relays 0-2 in byte 2 bits 0x20-0x80, 3-10 in byte 1, 11-18 in byte 0; M/P/R/T commands', () => {
  const only = (relay: number) => [...packRelays('0'.repeat(relay) + '1' + '0'.repeat(18 - relay))];
  assert.deepEqual(only(0), [0, 0, 0x20]);
  assert.deepEqual(only(2), [0, 0, 0x80]);
  assert.deepEqual(only(3), [0, 0x01, 0]);
  assert.deepEqual(only(10), [0, 0x80, 0]);
  assert.deepEqual(only(11), [0x01, 0, 0]);
  assert.deepEqual(only(18), [0x80, 0, 0]);
  const codes = '1010011001110001011';
  assert.equal(unpackRelays(packRelays(codes)), codes);
  assert.equal(unpackRelays(Uint8Array.of(0x1f, 0, 0xff)), '111' + '0'.repeat(8) + '11111000');
  const base = '0'.repeat(19);
  const set = (relay: number) => base.slice(0, relay) + '1' + base.slice(relay + 1);
  assert.equal(relayCommand(base, base), S30.M);
  assert.equal(relayCommand(base, set(1)), S30.M);
  assert.equal(relayCommand(base, set(3)), S30.R);
  assert.equal(relayCommand(base, set(11)), S30.P);
  assert.equal(relayCommand(base, set(4).slice(0, 12) + '1' + base.slice(13)), S30.T);
  assert.deepEqual([...masterCodeBytes('0907')], [0, 9, 0, 7]);
  assert.throws(() => masterCodeBytes('12a4'), Series30Error);
});

test("pull residents: pre-flush, X/G board info, I + binary master code, X/A config 'AAAA', F clock, B image, X", async () => {
  const board = new SimBoard();
  const lines: string[] = [];
  const image = await pullResidentsImage(board.connect, {
    masterCode: '1234',
    timing: FAST,
    onStatus: (l) => lines.push(l),
    now: () => new Date(2026, 11, 6, 13, 30),
  });
  assert.deepEqual(image, board.image);
  assert.equal(board.connects, 1);
  const wire = board.wire[0];
  assert.ok(wire);
  assert.deepEqual(wire.slice(0, 7), [S30.X, S30.G, S30.I, 1, 2, 3, 4]);
  assert.deepEqual(wire.slice(7), [
    S30.X,
    S30.A,
    S30.F,
    0x30,
    0xa1,
    0x06,
    0x12,
    1,
    0x26,
    S30.B,
    S30.X,
  ]);
  assert.deepEqual(board.clock, [0x30, 0xa1, 0x06, 0x12, 1, 0x26]);
  assert.ok(lines.some((l) => l.startsWith('Board 0x50')));
});

test("pull residents on a pre-0x50 board: no 'I'; the 'A' reply echoes the master code digits", async () => {
  const board = new SimBoard();
  board.protocol = 0x45;
  await pullResidentsImage(board.connect, { masterCode: '1234', timing: FAST });
  const wire = board.wire[0];
  assert.ok(wire);
  assert.deepEqual(wire.slice(0, 5), [S30.X, S30.G, S30.X, S30.A, S30.F]);
  assert.deepEqual(wire.slice(11), [S30.B, S30.X]);
  board.masterCode = '4321';
  await assert.rejects(
    pullResidentsImage(board.connect, { masterCode: '1234', timing: FAST }),
    /rejected the master code/,
  );
});

test("a wrong master code or an incompatible board is not retried, and the host aborts with 'E'", async () => {
  const board = new SimBoard();
  await assert.rejects(
    pullResidentsImage(board.connect, { masterCode: '9999', timing: FAST }),
    (err: Series30Error) => err.retryable === false && /rejected the master code/.test(err.message),
  );
  assert.equal(board.connects, 1);
  assert.equal(board.wire[0]?.at(-1), S30.E);
  const old = new SimBoard();
  old.firmware = 0x10;
  await assert.rejects(
    pullResidentsImage(old.connect, { masterCode: '1234', timing: FAST }),
    /not compatible \(firmware 0x10/,
  );
  assert.equal(old.connects, 1);
  const small = new SimBoard();
  await assert.rejects(
    pullResidentsImage(small.connect, { masterCode: '1234', timing: FAST, expectedCapacity: 1000 }),
    /3000 directory entries, expected 1000/,
  );
});

test('a board that never answers the wake-up is retried sessionRetries times, each ending with E', async () => {
  const board = new SimBoard();
  board.silent = true;
  await assert.rejects(
    pullTransactionsImage(board.connect, { masterCode: '1234', timing: FAST }),
    /did not answer the wake-up X/,
  );
  assert.equal(board.connects, 3);
  for (const wire of board.wire) assert.equal(wire.at(-1), S30.E);
});

test("pull transactions: 'C' returns the 100,006-byte TMP.BIN, then 'X'", async () => {
  const board = new SimBoard();
  const data = await pullTransactionsImage(board.connect, { masterCode: '1234', timing: FAST });
  assert.deepEqual(data, board.transactions);
  const wire0 = board.wire[0];
  assert.ok(wire0);
  assert.equal(commands(wire0).slice(-2), 'CX');
});

test("send residents: 'D', header with stamps at 0x15/0x19, 0xFF piece 3 (firmware < 0x32), names, 0xFF pad, phone, cards; final X", async () => {
  const board = new SimBoard();
  const image = sendPattern(5);
  const result = await sendResidentsImage(board.connect, image, {
    masterCode: '1234',
    timing: FAST,
    stamp1: 0x11223344,
    now: () => new Date(1_800_000_000_000),
  });
  assert.deepEqual(result, {
    outcome: 'sent',
    stamp1: 0x11223344,
    stamp2: 1_800_000_000,
    firmware: 0x31,
  });
  const got = board.received;
  assert.ok(got);
  assert.equal(u32(got, 0x15), 0x11223344);
  assert.equal(u32(got, 0x19), 1_800_000_000);
  assert.deepEqual(got.subarray(0, 0x15), image.subarray(0, 0x15));
  assert.deepEqual(got.subarray(0x1d, 0xc00), image.subarray(0x1d, 0xc00));
  assert.ok(got.subarray(0xc00, 0xf80).every((b) => b === 0xff));
  assert.deepEqual(got.subarray(0xf80, 64000), image.subarray(0xf80, 64000));
  assert.ok(got.subarray(64000, 64000 + 0x1380).every((b) => b === 0xff));
  assert.deepEqual(got.subarray(64000 + 0x1380), image.subarray(64000 + 0x1380));
  // FUN_004cc2b0: the board's final 'X' ends the session; the host sends nothing after the last cards byte.
  const wire0 = board.wire[0];
  assert.ok(wire0);
  assert.equal(wire0[wire0.length - 1 - S30_IMAGE_SIZE], S30.D);
  assert.deepEqual(wire0.slice(-4), [...image.subarray(S30_IMAGE_SIZE - 4)]);
});

test('send residents on firmware 0x32 includes image 0xC00-0xF80 in header piece 3', async () => {
  const board = new SimBoard();
  board.firmware = 0x32;
  const image = pattern(S30_IMAGE_SIZE, 6);
  await sendResidentsImage(board.connect, image, { masterCode: '1234', timing: FAST });
  assert.ok(board.received);
  assert.deepEqual(board.received.subarray(0xc00, 0xf80), image.subarray(0xc00, 0xf80));
});

test('send residents on firmware !== 0x32 refuses non-0xFF bytes at [0xC00, 0xF80) before D, while 0xBFF and 0xF80 boundaries pass', async () => {
  // Refuses at exact start (0xC00) and end (0xF7F) of tail without writing 'D', retrying, or calling onBodyStart.
  for (const offset of [0xc00, 0xf7f]) {
    const board = new SimBoard();
    board.firmware = 0x31;
    const image = sendPattern(21);
    image[offset] = 0x00;
    let bodyStarted = 0;
    await assert.rejects(
      sendResidentsImage(board.connect, image, {
        masterCode: '1234',
        timing: FAST,
        now: sendNow,
        onBodyStart: () => {
          bodyStarted++;
        },
      }),
      (err: unknown) =>
        err instanceof Series30Error &&
        err.code === 'UNSUPPORTED_FIRMWARE_TAIL' &&
        err.retryable === false &&
        err.message === 'Board firmware 0x31 cannot store header data at 0xC00–0xF80.',
    );
    assert.equal(board.connects, 1, `offset 0x${offset.toString(16)} must not retry`);
    assert.equal(board.received, null);
    assert.equal(bodyStarted, 0);
    const wire0 = board.wire[0];
    assert.ok(wire0);
    assert.equal(wire0.includes(S30.D), false, `offset 0x${offset.toString(16)} must not write D`);
    assert.equal(wire0.at(-1), S30.E);
  }

  // Adjacent boundaries outside [0xC00, 0xF80) — 0xBFF (area-code entry 223 straddle) and 0xF80 — pass on fw !== 0x32.
  const boundaryBoard = new SimBoard();
  boundaryBoard.firmware = 0x31;
  const boundaryImage = sendPattern(22);
  boundaryImage[0xbff] = 0x42;
  boundaryImage[0xf80] = 0x43;
  const boundaryRes = await sendResidentsImage(boundaryBoard.connect, boundaryImage, {
    masterCode: '1234',
    timing: FAST,
  });
  assert.equal(boundaryRes.outcome, 'sent');
  assert.ok(boundaryBoard.received);
  assert.equal(boundaryBoard.received[0xbff], 0x42);
  assert.equal(boundaryBoard.received[0xf80], 0x43);
  assert.ok(boundaryBoard.received.subarray(0xc00, 0xf80).every((b) => b === 0xff));

  // Verify ignore ranges remain unchanged: [0x15, 0x1D) plus [0xC00, 0xF80) for fw !== 0x32, stamps only for fw === 0x32.
  assert.deepEqual(series30VerifyIgnore(0x31), {
    'names.bin': [
      [0x15, 0x1d],
      [0xc00, 0xf80],
    ],
  });
  assert.deepEqual(series30VerifyIgnore(0x32), {
    'names.bin': [[0x15, 0x1d]],
  });
});

test("an 'E' from the board mid-send fails the attempt (host sends 'E') and the retry sends everything again", async () => {
  const board = new SimBoard();
  board.abortSendAt = 0xf80 + 5 * 0x400;
  const image = sendPattern(7);
  const lines: string[] = [];
  const result = await sendResidentsImage(board.connect, image, {
    masterCode: '1234',
    timing: FAST,
    onStatus: (l) => lines.push(l),
  });
  assert.equal(result.outcome, 'sent');
  assert.equal(board.connects, 2);
  assert.equal(board.wire[0]?.at(-1), S30.E);
  assert.ok(lines.some((l) => /aborted the send \(E\) during names/.test(l)));
  assert.ok(board.received);
  assert.deepEqual(board.received.subarray(0xf80, 64000), image.subarray(0xf80, 64000));
});

test("a retry after a full transmission whose stamps the board reports sends 'H' instead of resending", async () => {
  const board = new SimBoard();
  board.dropFinalX = true;
  const image = sendPattern(8);
  // A fixed clock: the 'F' clock bytes are on the wire, and minute 44 is BCD 0x44, the byte of 'D'.
  const result = await sendResidentsImage(board.connect, image, {
    masterCode: '1234',
    timing: { ...FAST, retryTimeoutMs: 1 },
    stamp1: 1234567,
    now: sendNow,
  });
  assert.equal(result.outcome, 'resumed');
  assert.equal(result.stamp1, 1234567);
  assert.equal(board.connects, 2);
  const second = board.wire[1];
  assert.ok(second);
  assert.ok(second.includes(S30.H));
  assert.ok(!second.includes(S30.D));
  assert.equal(second.length < 64, true);
  assert.equal(second.at(-1), S30.H, "no trailing 'X' after 'H'");
});

test("relays: no handshake or master code; 'K' reads 3 bytes, set sends the M/P/R/T letter then 3 packed bytes and expects 'O'", async () => {
  const board = new SimBoard();
  board.relays = '1' + '0'.repeat(18);
  assert.equal(await getRelayCodes(board.connect, { timing: FAST }), board.relays);
  assert.deepEqual(board.wire[0], [S30.K], "GetRelays closes without a trailing 'X'");
  const wanted = '1' + '0'.repeat(10) + '1' + '0'.repeat(7);
  const { command, codes } = await setRelayCodes(board.connect, board.relays, wanted, {
    timing: FAST,
  });
  assert.equal(command, 'P');
  assert.equal(codes, wanted);
  assert.deepEqual(
    board.wire[1],
    [S30.P, 0x01, 0x00, 0x20],
    "SetRelays closes without a trailing 'X'",
  );
  assert.equal(board.relays, wanted);
  const unknown = await setRelayCodes(board.connect, wanted, '2' + wanted.slice(1), {
    timing: FAST,
  });
  assert.equal(unknown.codes[0], '0');
  assert.equal(unknown.command, 'M');
});

test("relays: a reply other than 'O' is refused and the link is closed without a trailing 'E' or 'X'", async () => {
  const board = new SimBoard();
  const connect = async (): Promise<ByteStream> => {
    const stream = await board.connect();
    return {
      ...stream,
      read: async (count, ms) => {
        const r = await stream.read(count, ms);
        return r.length ? Uint8Array.of(0x3f) : r;
      },
    };
  };
  let closed = 0;
  const counted = async (): Promise<ByteStream> => {
    const stream = await connect();
    return {
      ...stream,
      close: () => {
        closed++;
        return Promise.resolve();
      },
    };
  };
  await assert.rejects(
    setRelayCodes(counted, '0'.repeat(19), '1'.repeat(19), { timing: FAST }),
    /Unrecognized relay response 0x3f/,
  );
  assert.deepEqual(board.wire[0], [S30.T, 0xff, 0xff, 0xe0]);
  assert.equal(closed, 1);
});

test("send: an 'E' anywhere in the board's mid-send chunk aborts the attempt", async () => {
  const board = new SimBoard();
  board.abortSendAt = 0xf80 + 3 * 0x400;
  board.abortPrefix = [0x00, 0x11];
  const lines: string[] = [];
  const result = await sendResidentsImage(board.connect, sendPattern(9), {
    masterCode: '1234',
    timing: FAST,
    onStatus: (l) => lines.push(l),
  });
  assert.equal(result.outcome, 'sent');
  assert.equal(board.connects, 2);
  assert.ok(lines.some((l) => /aborted the send \(E\) during names/.test(l)));
});

test("send: DoorKing32's 22-byte status frame (0x16 at offset 16) completes the send like the final 'X'", async () => {
  const board = new SimBoard();
  const frame = Array.from({ length: 22 }, (_, i) => (i === 16 ? 0x16 : 0x30 + i));
  board.finalReply = frame;
  const result = await sendResidentsImage(board.connect, sendPattern(10), {
    masterCode: '1234',
    timing: FAST,
  });
  assert.equal(result.outcome, 'sent');
  assert.equal(board.connects, 1);
  assert.notEqual(board.wire[0]?.at(-1), S30.X);
});

test("send: an 'E' instead of the final 'X' fails the attempt at once", async () => {
  const board = new SimBoard();
  board.finalReply = [S30.E];
  const lines: string[] = [];
  const timing = { ...FAST, retryTimeoutMs: 5_000, sessionRetries: 1 };
  const started = Date.now();
  await assert.rejects(
    sendResidentsImage(board.connect, sendPattern(11), {
      masterCode: '1234',
      timing,
      onStatus: (l) => lines.push(l),
    }),
    /reported an error \(E\) after the send/,
  );
  assert.ok(Date.now() - started < 4_000);
});

test("send: the final 'X' wait is at least retryTimeoutMs even when the expected wire time has already passed", async () => {
  const board = new SimBoard();
  board.finalDelayMs = 150;
  const result = await sendResidentsImage(board.connect, sendPattern(12), {
    masterCode: '1234',
    timing: { ...FAST, retryTimeoutMs: 400, sessionRetries: 1 },
  });
  assert.equal(result.outcome, 'sent');
});

test('handshake replies fragmented to one byte per read are collected by wall clock, not a read count', async () => {
  const board = new SimBoard();
  board.readLimit = 1;
  // 5 reads of 50 ms would cover only 5 of the 12 'A' bytes; the reply is collected until the 200 ms deadline.
  const data = await pullTransactionsImage(board.connect, {
    masterCode: '1234',
    timing: { ...FAST, handshakeMs: 50, retryTimeoutMs: 200, idleTimeoutMs: 200 },
  });
  assert.deepEqual(data, board.transactions);
  assert.equal(board.connects, 1);
});

test('firmwareRange: the family range is enforced inclusively, the default stays 0x1f-0x32, and a refusal is not retried', async () => {
  const pull = (firmware: number, firmwareRange?: readonly [number, number]) => {
    const board = new SimBoard();
    board.firmware = firmware;
    return {
      board,
      run: pullResidentsImage(board.connect, {
        masterCode: '1234',
        timing: FAST,
        ...(firmwareRange ? { firmwareRange } : {}),
      }),
    };
  };
  for (const firmware of [0x15, 0x1e])
    assert.deepEqual(await pull(firmware, [0x15, 0x1e]).run, new SimBoard().image);
  for (const firmware of [0x14, 0x1f]) {
    const { board, run } = pull(firmware, [0x15, 0x1e]);
    await assert.rejects(
      run,
      (err: Series30Error) =>
        err.retryable === false &&
        err.message ===
          `The board in the field is not compatible (firmware 0x${firmware.toString(16)}; this gate needs 0x15-0x1e)`,
    );
    assert.equal(board.connects, 1);
  }
  await assert.rejects(
    pull(0x1e).run,
    (err: Series30Error) =>
      err.message ===
      'The board in the field is not compatible (firmware 0x1e; this gate needs 0x1f-0x32)',
  );
});

const STAMPED = { stamp1: 1_700_000_000, stamp2: 1_700_000_500 };
const sendNow = () => new Date(2026, 11, 6, 13, 30);
const stampedBoard = (stamp1: number, stamp2: number): SimBoard => {
  const board = new SimBoard();
  board.stamp1 = stamp1;
  board.stamp2 = stamp2;
  return board;
};

test('expectedStamps: a board that still reports the expected stamps is sent to', async () => {
  const board = stampedBoard(STAMPED.stamp1, STAMPED.stamp2);
  const result = await sendResidentsImage(board.connect, sendPattern(13), {
    masterCode: '1234',
    timing: FAST,
    expectedStamps: STAMPED,
  });
  assert.equal(result.outcome, 'sent');
  assert.equal(board.connects, 1);
  assert.ok(board.received);
});

test("expectedStamps: either stamp differing refuses with BOARD_CHANGED_OUT_OF_BAND, not retried, no 'D' on the wire", async () => {
  for (const [stamp1, stamp2] of [
    [STAMPED.stamp1, STAMPED.stamp2 + 1],
    [STAMPED.stamp1 + 1, STAMPED.stamp2],
  ] as const) {
    const board = stampedBoard(stamp1, stamp2);
    await assert.rejects(
      sendResidentsImage(board.connect, sendPattern(14), {
        masterCode: '1234',
        timing: FAST,
        now: sendNow,
        expectedStamps: STAMPED,
      }),
      (err: Series30Error) =>
        err instanceof Series30Error &&
        err.code === 'BOARD_CHANGED_OUT_OF_BAND' &&
        err.retryable === false &&
        err.message ===
          'This system was programmed from another PC since the last pull. Pull residents first, or send again and choose to overwrite.',
    );
    assert.equal(board.connects, 1);
    assert.equal(board.received, null);
    // The whole handshake, clock set included, ran; then only the abort 'E'.
    assert.deepEqual(board.wire[0], [
      S30.X,
      S30.G,
      S30.I,
      1,
      2,
      3,
      4,
      S30.X,
      S30.A,
      S30.F,
      0x30,
      0xa1,
      0x06,
      0x12,
      1,
      0x26,
      S30.E,
    ]);
    assert.deepEqual([board.stamp1, board.stamp2], [stamp1, stamp2]);
  }
});

test('expectedStamps: no check when null or absent, when the board stamps are blank, or when the board gives no board info', async () => {
  const cases: Array<{
    name: string;
    board: SimBoard;
    expectedStamps?: { stamp1: number; stamp2: number } | null;
  }> = [
    { name: 'null', board: stampedBoard(1, 2), expectedStamps: null },
    { name: 'absent', board: stampedBoard(1, 2) },
    { name: 'blank 0/0', board: stampedBoard(0, 0), expectedStamps: STAMPED },
    {
      name: 'blank 0xFFFFFFFF',
      board: stampedBoard(0xffffffff, 0xffffffff),
      expectedStamps: STAMPED,
    },
  ];
  const noInfo = stampedBoard(1, 2);
  noInfo.noBoardInfo = true;
  cases.push({ name: 'no board info', board: noInfo, expectedStamps: STAMPED });
  for (const { name, board, expectedStamps } of cases) {
    const result = await sendResidentsImage(board.connect, sendPattern(15), {
      masterCode: '1234',
      timing: FAST,
      ...(expectedStamps !== undefined ? { expectedStamps } : {}),
    });
    assert.equal(result.outcome, 'sent', name);
    assert.equal(board.connects, 1, name);
  }
  const noInfoWire = noInfo.wire[0];
  assert.ok(noInfoWire);
  assert.ok(
    !commands(noInfoWire.slice(0, 4)).includes('I'),
    'the no-board-info board took no master code by I',
  );
});

test("expectedStamps: the resume case still sends 'H' though the board now reports this send's stamps", async () => {
  const board = stampedBoard(STAMPED.stamp1, STAMPED.stamp2);
  board.dropFinalX = true;
  const result = await sendResidentsImage(board.connect, sendPattern(16), {
    masterCode: '1234',
    timing: { ...FAST, retryTimeoutMs: 1 },
    stamp1: 1234567,
    now: sendNow,
    expectedStamps: STAMPED,
  });
  assert.equal(result.outcome, 'resumed');
  assert.equal(board.connects, 2);
  assert.notEqual(board.stamp2, STAMPED.stamp2);
  const wire1 = board.wire[1];
  assert.ok(wire1);
  assert.equal(wire1.at(-1), S30.H);
  assert.ok(!wire1.includes(S30.D));
});

test('expectedStamps: after an attempt aborted past header piece 0, the retry sends though the board reports the new stamps', async () => {
  const board = stampedBoard(STAMPED.stamp1, STAMPED.stamp2);
  board.takesHeaderStamps = true;
  board.abortSendAt = 0xf80 + 2 * 0x400;
  const image = sendPattern(17);
  const result = await sendResidentsImage(board.connect, image, {
    masterCode: '1234',
    timing: FAST,
    stamp1: 1234567,
    expectedStamps: STAMPED,
  });
  assert.equal(result.outcome, 'sent');
  assert.equal(board.connects, 2);
  const wire0 = board.wire[0];
  const wire1 = board.wire[1];
  assert.ok(wire0 && wire1);
  assert.equal(wire0.at(-1), S30.E);
  assert.equal(wire1[wire1.length - 1 - S30_IMAGE_SIZE], S30.D);
  assert.ok(board.received);
  assert.deepEqual(board.received.subarray(0xf80, 64000), image.subarray(0xf80, 64000));
  assert.equal(board.stamp1, 1234567);
});

test('onBodyStart (UD-B9): fires once on first body write, not on stamp mismatch or wire callers without it', async () => {
  const board = stampedBoard(STAMPED.stamp1, STAMPED.stamp2);
  board.takesHeaderStamps = true;
  board.abortSendAt = 0xf80 + 2 * 0x400;
  let calls = 0;
  await sendResidentsImage(board.connect, sendPattern(18), {
    masterCode: '1234',
    timing: FAST,
    expectedStamps: STAMPED,
    onBodyStart: () => {
      calls++;
    },
  });
  assert.equal(calls, 1);

  // Stamp mismatch aborts before 'D', so onBodyStart does not fire.
  const mismatchBoard = stampedBoard(STAMPED.stamp1, STAMPED.stamp2 + 1);
  let mismatchCalls = 0;
  await assert.rejects(
    sendResidentsImage(mismatchBoard.connect, sendPattern(19), {
      masterCode: '1234',
      timing: FAST,
      expectedStamps: STAMPED,
      onBodyStart: () => {
        mismatchCalls++;
      },
    }),
  );
  assert.equal(mismatchCalls, 0);

  // Wire callers omitting onBodyStart work unchanged.
  const wireBoard = stampedBoard(STAMPED.stamp1, STAMPED.stamp2);
  const wireRes = await sendResidentsImage(wireBoard.connect, sendPattern(20), {
    masterCode: '1234',
    timing: FAST,
    expectedStamps: STAMPED,
  });
  assert.equal(wireRes.outcome, 'sent');
});

test('SimBoard over simulated slow half-duplex link (scaled 250 ms RTT, echo loss, 1920 B/s) passes with bridge timing', async () => {
  const SCALED_TIMING: Series30Timing = {
    preFlushMs: 15,
    handshakeMs: 4,
    commMs: 4,
    retryTimeoutMs: 100,
    idleTimeoutMs: 200,
    relayPreFlushMs: 5,
    relaySetDelayMs: 1,
    relayResponseMs: 300,
    sendWireMs: 2040,
    abortDelayMs: 30,
    sessionRetries: 3,
  };

  const board = new SimBoard();
  board.readLimit = 1024;
  const RTT_MS = 2;
  let dropOneWakeEcho = true;
  const sleep = (ms: number) =>
    new Promise<void>((r) => {
      setTimeout(r, ms);
    });

  const slowHalfDuplexConnect = async (): Promise<ByteStream> => {
    const inner = await board.connect();
    let turnPending = false;
    return {
      async write(data: Uint8Array) {
        turnPending = true;
        if (data.length >= 256) await sleep(1);
        await inner.write(data);
        // Simulate losing the very first wake-up 'X' echo on the radio link.
        if (dropOneWakeEcho && data.length === 1 && data[0] === S30.X) {
          dropOneWakeEcho = false;
          await inner.drain(0);
        }
      },
      async read(count: number, timeoutMs: number) {
        if (timeoutMs === 0) return inner.read(count, 0);
        if (turnPending) {
          turnPending = false;
          if (RTT_MS > timeoutMs) return new Uint8Array(0);
          await sleep(RTT_MS);
          return inner.read(count, Math.max(1, timeoutMs - RTT_MS));
        }
        return inner.read(count, timeoutMs);
      },
      async drain(ms: number) {
        await sleep(Math.min(ms, 5));
        return inner.drain(0);
      },
      close: () => inner.close(),
    };
  };

  // 1. Pull residents (handshake with lost echo + 128 KB download).
  const pulled = await pullResidentsImage(slowHalfDuplexConnect, {
    masterCode: '1234',
    timing: SCALED_TIMING,
  });
  assert.equal(Buffer.compare(pulled, board.image), 0);

  // 2. Send residents (handshake + 128 KB upload).
  const nextImage = sendPattern(99);
  const sent = await sendResidentsImage(slowHalfDuplexConnect, nextImage, {
    masterCode: '1234',
    timing: SCALED_TIMING,
  });
  assert.equal(sent.outcome, 'sent');
  assert.ok(board.received);
  assert.equal(
    Buffer.compare(board.received.subarray(0xf80, 64000), nextImage.subarray(0xf80, 64000)),
    0,
  );

  // 3. Relays (set + get).
  const wanted = '1' + '0'.repeat(18);
  const setRes = await setRelayCodes(slowHalfDuplexConnect, board.relays, wanted, {
    timing: SCALED_TIMING,
  });
  assert.equal(setRes.codes, wanted);
  const getRes = await getRelayCodes(slowHalfDuplexConnect, { timing: SCALED_TIMING });
  assert.equal(getRes, wanted);
});

test('relayCommandLetter selects M/R/P/T, onProgress emits monotonic 0-100%, and AbortSignal cancels without retry', async () => {
  const base = '0'.repeat(19);
  assert.equal(relayCommandLetter(base, base), 'M');
  assert.equal(relayCommandLetter(base, '0001' + '0'.repeat(15)), 'R');
  assert.equal(relayCommandLetter(base, '0'.repeat(11) + '1' + '0'.repeat(7)), 'P');
  assert.equal(relayCommandLetter(base, '0001' + '0'.repeat(7) + '1' + '0'.repeat(7)), 'T');

  const board = new SimBoard();
  const pullProgress: number[] = [];
  await pullResidentsImage(board.connect, {
    masterCode: '1234',
    timing: FAST,
    onProgress: (pct) => pullProgress.push(pct),
  });
  assert.ok(pullProgress.length > 0);
  assert.equal(pullProgress[pullProgress.length - 1], 100);
  for (let i = 1; i < pullProgress.length; i++) {
    const cur = pullProgress[i];
    const prev = pullProgress[i - 1];
    assert.ok(cur !== undefined && prev !== undefined && cur >= prev);
  }

  const sendProgress: number[] = [];
  await sendResidentsImage(board.connect, sendPattern(17), {
    masterCode: '1234',
    timing: FAST,
    onProgress: (pct) => sendProgress.push(pct),
  });
  assert.equal(sendProgress[sendProgress.length - 1], 100);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    pullResidentsImage(board.connect, {
      masterCode: '1234',
      timing: FAST,
      signal: controller.signal,
    }),
    (err: unknown) => err instanceof Series30Error && !err.retryable && /abort/i.test(err.message),
  );
});

test('setRelayCodes onDispatched: skipped on pre-dispatch abort, fires before command letter, finishes packed write on gap abort, and fires on reply timeout/abort', async () => {
  const base = '0'.repeat(19);
  const desired = '1' + '0'.repeat(18);
  const expectedPacked = [...packRelays(desired)];

  // 1. Pre-dispatch abort: onDispatched must not fire and nothing is written.
  const preBoard = new SimBoard();
  const preAbort = new AbortController();
  preAbort.abort();
  let preCalls = 0;
  await assert.rejects(
    setRelayCodes(preBoard.connect, base, desired, {
      timing: FAST,
      signal: preAbort.signal,
      onDispatched: () => {
        preCalls++;
      },
    }),
    (err: unknown) => err instanceof Series30Error && !err.retryable && /abort/i.test(err.message),
  );
  assert.equal(preCalls, 0);
  assert.equal(preBoard.connects, 0);

  // 2. Normal call: onDispatched fires before the command letter write.
  const orderBoard = new SimBoard();
  const events: string[] = [];
  const orderConnect = async (): Promise<ByteStream> => {
    const inner = await orderBoard.connect();
    return {
      ...inner,
      write: (data) => {
        events.push(`write:${data.length}:${data[0]}`);
        return inner.write(data);
      },
    };
  };
  await setRelayCodes(orderConnect, base, desired, {
    timing: FAST,
    onDispatched: () => {
      events.push('dispatched');
    },
  });
  assert.deepEqual(events, ['dispatched', `write:1:${S30.M}`, `write:3:${expectedPacked[0]}`]);

  // 3. Abort during the 50 ms gap after command letter: packed bytes are still sent.
  const gapBoard = new SimBoard();
  const gapAbort = new AbortController();
  let gapCalls = 0;
  const gapConnect = async (): Promise<ByteStream> => {
    const inner = await gapBoard.connect();
    return {
      ...inner,
      write: (data) => {
        if (data.length === 1 && data[0] === S30.M) gapAbort.abort();
        return inner.write(data);
      },
    };
  };
  await assert.rejects(
    setRelayCodes(gapConnect, base, desired, {
      timing: { ...FAST, relaySetDelayMs: 10 },
      signal: gapAbort.signal,
      onDispatched: () => {
        gapCalls++;
      },
    }),
    (err: unknown) => err instanceof Series30Error && !err.retryable && /abort/i.test(err.message),
  );
  assert.equal(gapCalls, 1);
  assert.deepEqual(gapBoard.wire[0], [S30.M, ...expectedPacked]);

  // 4. Reply timeout: onDispatched already fired.
  const silentBoard = new SimBoard();
  silentBoard.readLimit = 0;
  let timeoutCalls = 0;
  await assert.rejects(
    setRelayCodes(silentBoard.connect, base, desired, {
      timing: { ...FAST, relayResponseMs: 5 },
      onDispatched: () => {
        timeoutCalls++;
      },
    }),
    (err: unknown) => err instanceof Series30Error && /not received/i.test(err.message),
  );
  assert.equal(timeoutCalls, 1);
  assert.deepEqual(silentBoard.wire[0], [S30.M, ...expectedPacked]);

  // 5. Abort right as the board's real 'O' reply arrives: still rejects as non-retryable abort.
  const replyAbortBoard = new SimBoard();
  const replyAbort = new AbortController();
  let replyAbortCalls = 0;
  const replyAbortConnect = async (): Promise<ByteStream> => {
    const inner = await replyAbortBoard.connect();
    return {
      ...inner,
      read: async (count, ms) => {
        replyAbort.abort();
        return inner.read(count, ms);
      },
    };
  };
  await assert.rejects(
    setRelayCodes(replyAbortConnect, base, desired, {
      timing: FAST,
      signal: replyAbort.signal,
      onDispatched: () => {
        replyAbortCalls++;
      },
    }),
    (err: unknown) => err instanceof Series30Error && !err.retryable && /abort/i.test(err.message),
  );
  assert.equal(replyAbortCalls, 1);
  assert.deepEqual(replyAbortBoard.wire[0], [S30.M, ...expectedPacked]);
});

test('H-19 & DM-05: endClean close failure after a successful transfer does not retry, abort, or double-close', async () => {
  const board = new SimBoard();
  let closeCalls = 0;
  const connect = async (): Promise<ByteStream> => {
    const inner = await board.connect();
    return {
      ...inner,
      close: () => {
        closeCalls++;
        return Promise.reject(new Error('socket close failed'));
      },
    };
  };

  const image = await pullResidentsImage(connect, {
    masterCode: '1234',
    timing: FAST,
  });
  assert.deepEqual(image, board.image);
  assert.equal(board.connects, 1, 'must not retry after a completed transfer');
  assert.equal(closeCalls, 1, 'must not double-close stream');
  assert.equal(board.wire[0]?.at(-1), S30.X, 'must not send E abort after completed transfer');
});

test('DH-08: abortStream runs before onStatus error callback, bounds hanging E write, and preserves original error', async () => {
  const board = new SimBoard();
  const order: string[] = [];
  const connect = async (): Promise<ByteStream> => {
    const inner = await board.connect();
    return {
      ...inner,
      write: (data) => {
        if (data.length === 1 && data[0] === S30.E) order.push('abortE');
        return inner.write(data);
      },
      close: () => {
        order.push('close');
        return inner.close();
      },
    };
  };

  await assert.rejects(
    pullResidentsImage(connect, {
      masterCode: '9999',
      timing: FAST,
      onStatus: (line) => {
        if (line.startsWith('Error:')) {
          order.push('onStatusError');
          throw new Error('status observer failed');
        }
      },
    }),
    (err: unknown) =>
      err instanceof ProtocolError &&
      err instanceof Series30Error &&
      !err.retryable &&
      /rejected the master code/.test(err.message),
  );
  assert.deepEqual(order, ['abortE', 'close', 'onStatusError']);

  // Hanging 'E' write must time out at cleanupWriteTimeoutMs and still close once.
  const hangBoard = new SimBoard();
  let hangCloses = 0;
  let sawE = false;
  const hangConnect = async (): Promise<ByteStream> => {
    const inner = await hangBoard.connect();
    return {
      ...inner,
      write: (data) => {
        if (data.length === 1 && data[0] === S30.E) {
          sawE = true;
          return new Promise<void>(() => {});
        }
        return inner.write(data);
      },
      close: () => {
        hangCloses++;
        return inner.close();
      },
    };
  };
  await assert.rejects(
    pullResidentsImage(hangConnect, {
      masterCode: '9999',
      timing: { ...FAST, cleanupWriteTimeoutMs: 15 },
    }),
    /rejected the master code/,
  );
  assert.equal(sawE, true);
  assert.equal(hangCloses, 1);

  // Always-throwing observer must not fail or retry a healthy transfer.
  const okBoard = new SimBoard();
  let observerCalls = 0;
  const image = await pullResidentsImage(okBoard.connect, {
    masterCode: '1234',
    timing: FAST,
    onStatus: () => {
      observerCalls++;
      throw new Error('always throwing observer');
    },
  });
  assert.ok(observerCalls > 0);
  assert.equal(okBoard.connects, 1);
  assert.deepEqual(image, okBoard.image);
});

test('M-22a: collectReply preserves valid protoLevel 0x58 in clean, echoed, and fragmented G replies', async () => {
  for (const { readLimit, prefixEcho } of [
    { readLimit: Infinity, prefixEcho: false },
    { readLimit: 1, prefixEcho: false },
    { readLimit: Infinity, prefixEcho: true },
    { readLimit: 1, prefixEcho: true },
  ]) {
    const board = new SimBoard();
    board.protocol = 0x58;
    board.stamp1 = 0x11223344;
    board.stamp2 = 0x55667788;
    board.readLimit = readLimit;
    const inner = await board.connect();
    let extraEcho = prefixEcho;
    const stream: ByteStream = prefixEcho
      ? {
          ...inner,
          read: async (count, ms) => {
            if (extraEcho && board.wire[0]?.includes(S30.G)) {
              extraEcho = false;
              if (readLimit === 1) return Uint8Array.of(S30.X);
              const chunk = await inner.read(count, ms);
              return Uint8Array.of(S30.X, ...chunk);
            }
            return inner.read(count, ms);
          },
        }
      : inner;
    const info = await handshake(stream, { masterCode: '1234', timing: FAST });
    assert.equal(info.hasBoardInfo, true, `readLimit=${readLimit}, echo=${prefixEcho}`);
    assert.equal(info.board[0], 0x58, `readLimit=${readLimit}, echo=${prefixEcho}`);
    assert.equal(info.stamp1, 0x11223344, `readLimit=${readLimit}, echo=${prefixEcho}`);
    assert.equal(info.stamp2, 0x55667788, `readLimit=${readLimit}, echo=${prefixEcho}`);
    assert.equal(board.lastCode, '1234', `proto 0x58 must send I master code`);
  }
});

test('M-22e & DM-05: relayCommandLetter validates length/chars, relay onStatus fires on error, and non-Error/abort cause normalize cleanly', async () => {
  const valid = '0'.repeat(19);
  assert.equal(relayCommandLetter(valid, '2' + '0'.repeat(18)), 'M');
  for (const bad of ['', '0'.repeat(18), '0'.repeat(20), '0'.repeat(18) + '3', 'a'.repeat(19)]) {
    assert.throws(
      () => relayCommandLetter(bad, valid),
      (err: unknown) => err instanceof Series30Error && !err.retryable,
    );
    assert.throws(
      () => relayCommandLetter(valid, bad),
      (err: unknown) => err instanceof Series30Error && !err.retryable,
    );
  }

  // relayCall wires onStatus on error and survives throwing onStatus.
  const silentBoard = new SimBoard();
  silentBoard.readLimit = 0;
  const statuses: string[] = [];
  await assert.rejects(
    getRelayCodes(silentBoard.connect, {
      timing: { ...FAST, relayResponseMs: 5 },
      onStatus: (line) => {
        statuses.push(line);
        throw new Error('relay observer failed');
      },
    }),
    /Timed out/,
  );
  assert.equal(statuses.length, 1);
  assert.match(statuses[0] ?? '', /^Error: Timed out/);

  // Non-Error rejection normalization.
  await assert.rejects(
    pullResidentsImage(
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- tests non-Error rejection normalization
      () => Promise.reject('non-error string'),
      { masterCode: '1234', timing: { ...FAST, sessionRetries: 1 } },
    ),
    (err: unknown) => err instanceof Error && err.message === 'non-error string',
  );

  // AbortSignal.reason preserved as cause.
  const controller = new AbortController();
  const reason = new Error('user aborted');
  controller.abort(reason);
  await assert.rejects(
    pullResidentsImage(new SimBoard().connect, {
      masterCode: '1234',
      timing: FAST,
      signal: controller.signal,
    }),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code === 'ABORTED' &&
      !err.retryable &&
      err.cause === reason,
  );
});

test('legacy HTTP status retry parity (v1.x deprecated): 403 and 409 stop retrying; 502 and plain Error retry', async () => {
  const statusErr = (status: number) => Object.assign(new Error(`http ${status}`), { status });
  for (const [label, makeErr, expectedConnects] of [
    ['403', () => statusErr(403), 1],
    ['409', () => statusErr(409), 1],
    ['502', () => statusErr(502), 3],
    ['plain', () => new Error('plain failure'), 3],
  ] as const) {
    let connects = 0;
    await assert.rejects(
      pullResidentsImage(
        () => {
          connects++;
          return Promise.reject(makeErr());
        },
        { masterCode: '1234', timing: { ...FAST, sessionRetries: 3 } },
      ),
    );
    assert.equal(
      connects,
      expectedConnects,
      `Series30 ${label} should connect ${expectedConnects}x`,
    );
  }
});

test('always-throwing onProgress during sendResidentsImage completes in one connect', async () => {
  const board = new SimBoard();
  let progressCalls = 0;
  const result = await sendResidentsImage(board.connect, sendPattern(42), {
    masterCode: '1234',
    timing: FAST,
    onProgress: () => {
      progressCalls++;
      throw new Error('progress UI crash');
    },
  });
  assert.equal(result.outcome, 'sent');
  assert.equal(board.connects, 1);
  assert.ok(progressCalls > 0);
});

test('Series30 normalizes raw DOMException-style AbortError from factory, read, and relayCall when signal is aborted', async () => {
  const factoryAbort = new AbortController();
  const factoryReason = new Error('s30 factory cancel');
  await assert.rejects(
    pullResidentsImage(
      () => {
        factoryAbort.abort(factoryReason);
        return Promise.reject(new DOMException('aborted in open', 'AbortError'));
      },
      { masterCode: '1234', timing: FAST, signal: factoryAbort.signal },
    ),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code === 'ABORTED' &&
      !err.retryable &&
      err.cause === factoryReason,
  );

  const readAbort = new AbortController();
  const readReason = new Error('s30 read cancel');
  const readBoard = new SimBoard();
  const readConnect = async (): Promise<ByteStream> => {
    const inner = await readBoard.connect();
    let reads = 0;
    return {
      ...inner,
      read: (count, ms, signal) => {
        reads++;
        if (reads === 2) {
          readAbort.abort(readReason);
          return Promise.reject(new DOMException('aborted in read', 'AbortError'));
        }
        return inner.read(count, ms, signal);
      },
    };
  };
  await assert.rejects(
    pullResidentsImage(readConnect, {
      masterCode: '1234',
      timing: FAST,
      signal: readAbort.signal,
    }),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code === 'ABORTED' &&
      !err.retryable &&
      err.cause === readReason,
  );
  assert.equal(readBoard.wire[0]?.at(-1), S30.E);

  // relayCall: factory rejection on abort.
  const relayFactoryAbort = new AbortController();
  const relayFactoryReason = new Error('relay factory cancel');
  await assert.rejects(
    getRelayCodes(
      () => {
        relayFactoryAbort.abort(relayFactoryReason);
        return Promise.reject(new DOMException('aborted in relay open', 'AbortError'));
      },
      { timing: FAST, signal: relayFactoryAbort.signal },
    ),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code === 'ABORTED' &&
      !err.retryable &&
      err.cause === relayFactoryReason,
  );

  // relayCall: read rejection on abort.
  const relayReadAbort = new AbortController();
  const relayReadReason = new Error('relay read cancel');
  const relayBoard = new SimBoard();
  const relayConnect = async (): Promise<ByteStream> => {
    const inner = await relayBoard.connect();
    return {
      ...inner,
      read: () => {
        relayReadAbort.abort(relayReadReason);
        return Promise.reject(new DOMException('aborted in relay read', 'AbortError'));
      },
    };
  };
  await assert.rejects(
    getRelayCodes(relayConnect, { timing: FAST, signal: relayReadAbort.signal }),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code === 'ABORTED' &&
      !err.retryable &&
      err.cause === relayReadReason,
  );
});

test('R2-1 & R3-2: collectReply handles echoed fragmented G replies, nine echoes + delayed G, and nine echoes + no-info', async () => {
  const gBytes = (proto: number, s1: number, s2: number): Uint8Array => {
    const out = new Uint8Array(9);
    out[0] = proto;
    const view = new DataView(out.buffer);
    view.setUint32(1, s1, true);
    view.setUint32(5, s2, true);
    return out;
  };
  const scriptedStream = (board: SimBoard, gReads: Uint8Array[]): ByteStream => {
    let idx = 0;
    let inG = false;
    const innerP = board.connect();
    return {
      async write(data) {
        const inner = await innerP;
        if (inG && (data[0] === S30.I || data[0] === S30.X || data[0] === S30.A)) {
          inG = false;
          await inner.drain(0);
        }
        const res = await inner.write(data);
        if (data.length === 1 && data[0] === S30.G) {
          inG = true;
          await inner.drain(0);
        }
        return res;
      },
      async read(count, ms, signal) {
        const inner = await innerP;
        if (inG && idx < gReads.length) {
          const next = gReads[idx++] ?? new Uint8Array(0);
          return next;
        }
        return inner.read(count, ms, signal);
      },
      async drain(ms) {
        return (await innerP).drain(ms);
      },
      async close() {
        return (await innerP).close();
      },
    };
  };
  const makeBoard = (protocol: number, stamp1: number, stamp2: number): SimBoard => {
    const b = new SimBoard();
    b.protocol = protocol;
    b.stamp1 = stamp1;
    b.stamp2 = stamp2;
    return b;
  };
  const timing = { ...FAST, handshakeMs: 5, retryTimeoutMs: 60 };

  // 1. Spare echo + 0x50 reply split 8+1 with an empty read between.
  const b50 = makeBoard(0x50, 0x11223344, 0x55667788);
  const full50 = gBytes(0x50, b50.stamp1, b50.stamp2);
  const info50 = await handshake(
    scriptedStream(b50, [
      Uint8Array.of(S30.X, ...full50.subarray(0, 8)),
      new Uint8Array(0),
      full50.subarray(8),
    ]),
    { masterCode: '1234', timing },
  );
  assert.equal(info50.hasBoardInfo, true);
  assert.equal(info50.board[0], 0x50);
  assert.equal(info50.stamp1, 0x11223344);
  assert.equal(info50.stamp2, 0x55667788);
  assert.equal(b50.lastCode, '1234');

  // 2. Spare echo + 0x45 reply split 8+1 with an empty read between (no 'I' sent).
  const b45 = makeBoard(0x45, 0x01020304, 0x05060708);
  const full45 = gBytes(0x45, b45.stamp1, b45.stamp2);
  const info45 = await handshake(
    scriptedStream(b45, [
      Uint8Array.of(S30.X, ...full45.subarray(0, 8)),
      new Uint8Array(0),
      full45.subarray(8),
    ]),
    { masterCode: '1234', timing },
  );
  assert.equal(info45.hasBoardInfo, true);
  assert.equal(info45.board[0], 0x45);
  assert.equal(info45.stamp1, 0x01020304);
  assert.equal(info45.stamp2, 0x05060708);
  assert.equal(b45.lastCode, '');

  // 3. Nine echoes followed by a delayed full G reply (0x50).
  const bEcho9 = makeBoard(0x50, 0xaabbccdd, 0x12345678);
  const fullEcho9 = gBytes(0x50, bEcho9.stamp1, bEcho9.stamp2);
  const infoEcho9 = await handshake(
    scriptedStream(bEcho9, [new Uint8Array(9).fill(S30.X), new Uint8Array(0), fullEcho9]),
    { masterCode: '1234', timing },
  );
  assert.equal(infoEcho9.hasBoardInfo, true);
  assert.equal(infoEcho9.board[0], 0x50);
  assert.equal(infoEcho9.stamp1, 0xaabbccdd);
  assert.equal(infoEcho9.stamp2, 0x12345678);

  // 4. Nine echoes followed by a one-byte no-info reply.
  const bNoInfo = makeBoard(0x45, 0, 0);
  bNoInfo.noBoardInfo = true;
  const infoNoInfo = await handshake(
    scriptedStream(bNoInfo, [
      new Uint8Array(9).fill(S30.X),
      new Uint8Array(0),
      Uint8Array.of(0x45),
    ]),
    { masterCode: '1234', timing },
  );
  assert.equal(infoNoInfo.hasBoardInfo, false);
  assert.equal(bNoInfo.lastCode, '');
});

test('R3-1 & R3-3: Series30 handles Object.create(null) rejection with cleanup and preserves plain-object status retry rules', async () => {
  const nullProto: unknown = Object.create(null);
  const board = new SimBoard();
  let closeCalls = 0;
  let reads = 0;
  const connect = async (): Promise<ByteStream> => {
    const inner = await board.connect();
    return {
      ...inner,
      read: (count, ms, signal) => {
        reads++;
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- tests Object.create(null) rejection cleanup
        if (reads === 2) return Promise.reject(nullProto);
        return inner.read(count, ms, signal);
      },
      close: () => {
        closeCalls++;
        return inner.close();
      },
    };
  };
  await assert.rejects(
    pullResidentsImage(connect, {
      masterCode: '1234',
      timing: { ...FAST, sessionRetries: 1 },
    }),
    (err: unknown) =>
      err instanceof Error && err.message === 'Non-error rejection' && err.cause === nullProto,
  );
  assert.equal(board.wire[0]?.at(-1), S30.E);
  assert.equal(closeCalls, 1);

  for (const [obj, expectedConnects] of [
    [{ status: 403, message: 'Forbidden' }, 1],
    [{ status: 409 }, 1],
    [{ status: 502 }, 3],
  ] as const) {
    let connects = 0;
    await assert.rejects(
      pullResidentsImage(
        () => {
          connects++;
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- tests plain-object status normalization
          return Promise.reject(obj);
        },
        { masterCode: '1234', timing: { ...FAST, sessionRetries: 3 } },
      ),
      (err: unknown) => err instanceof Error && err.cause === obj,
    );
    assert.equal(connects, expectedConnects, `Series30 plain object status ${obj.status}`);
  }
});

test('R3-4: standalone handshake normalizes raw abort without closing caller stream, and runner overrides retryable ABORTED error', async () => {
  const hsAbort = new AbortController();
  const hsReason = new Error('standalone s30 abort');
  const board = new SimBoard();
  const inner = await board.connect();
  let closeCalls = 0;
  const stream: ByteStream = {
    ...inner,
    read: () => {
      hsAbort.abort(hsReason);
      return Promise.reject(new DOMException('raw abort', 'AbortError'));
    },
    close: () => {
      closeCalls++;
      return inner.close();
    },
  };
  await assert.rejects(
    handshake(stream, { masterCode: '1234', timing: FAST, signal: hsAbort.signal }),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code === 'ABORTED' &&
      !err.retryable &&
      err.cause === hsReason,
  );
  assert.equal(closeCalls, 0, 'standalone handshake must not close caller stream');

  const factoryAbort = new AbortController();
  const factoryReason = new Error('override stale aborted');
  await assert.rejects(
    pullResidentsImage(
      () => {
        factoryAbort.abort(factoryReason);
        return Promise.reject(new ProtocolError('stale', true, { code: 'ABORTED' }));
      },
      { masterCode: '1234', timing: FAST, signal: factoryAbort.signal },
    ),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code === 'ABORTED' &&
      !err.retryable &&
      err.cause === factoryReason,
  );
});

test('R2-5: cancel arriving during cleanup preserves original error, closes once, and does not retry', async () => {
  // 1. Series 30 send refused with BOARD_CHANGED_OUT_OF_BAND, aborted during 'E' write.
  const sendBoard = stampedBoard(STAMPED.stamp1, STAMPED.stamp2 + 1);
  const sendAbort = new AbortController();
  let sendCloses = 0;
  const sendConnect = async (): Promise<ByteStream> => {
    const inner = await sendBoard.connect();
    return {
      ...inner,
      write: (data, signal) => {
        if (data.length === 1 && data[0] === S30.E) sendAbort.abort(new Error('late cancel'));
        return inner.write(data, signal);
      },
      close: () => {
        sendCloses++;
        return inner.close();
      },
    };
  };
  await assert.rejects(
    sendResidentsImage(sendConnect, sendPattern(21), {
      masterCode: '1234',
      timing: FAST,
      expectedStamps: STAMPED,
      signal: sendAbort.signal,
    }),
    (err: unknown) =>
      err instanceof Series30Error && err.code === 'BOARD_CHANGED_OUT_OF_BAND' && !err.retryable,
  );
  assert.equal(sendBoard.connects, 1);
  assert.equal(sendCloses, 1);

  // 2. relayCall read timeout, aborted during close().
  const relayBoard = new SimBoard();
  relayBoard.readLimit = 0;
  const relayAbort = new AbortController();
  let relayCloses = 0;
  const relayConnect = async (): Promise<ByteStream> => {
    const inner = await relayBoard.connect();
    return {
      ...inner,
      close: () => {
        relayCloses++;
        relayAbort.abort(new Error('late relay cancel'));
        return inner.close();
      },
    };
  };
  await assert.rejects(
    getRelayCodes(relayConnect, {
      timing: { ...FAST, relayResponseMs: 5 },
      signal: relayAbort.signal,
    }),
    (err: unknown) =>
      err instanceof Series30Error &&
      err.code !== 'ABORTED' &&
      /Timed out after 0 of 3 bytes/.test(err.message),
  );
  assert.equal(relayCloses, 1);
});

test('collectReply preserves 0x58 replies whose stamp1 starts with one to four 0x58 bytes (clean, echoed, fragmented)', async () => {
  for (const stamp1 of [0x11223358, 0x11225858, 0x6a585858, 0x58585858]) {
    for (const { readLimit, prefixEcho } of [
      { readLimit: Infinity, prefixEcho: false },
      { readLimit: Infinity, prefixEcho: true },
      { readLimit: 1, prefixEcho: false },
      { readLimit: 1, prefixEcho: true },
    ]) {
      const board = new SimBoard();
      board.protocol = 0x58;
      board.stamp1 = stamp1;
      board.stamp2 = 0x55667788;
      board.readLimit = readLimit;
      const inner = await board.connect();
      let extraEcho = prefixEcho;
      const stream: ByteStream = prefixEcho
        ? {
            ...inner,
            read: async (count, ms, signal) => {
              if (extraEcho && board.wire[0]?.includes(S30.G)) {
                extraEcho = false;
                if (readLimit === 1) return Uint8Array.of(S30.X);
                const chunk = await inner.read(count, ms, signal);
                return Uint8Array.of(S30.X, ...chunk);
              }
              return inner.read(count, ms, signal);
            },
          }
        : inner;
      const info = await handshake(stream, { masterCode: '1234', timing: FAST });
      const label = `stamp1=0x${stamp1.toString(16)}, readLimit=${readLimit}, echo=${prefixEcho}`;
      assert.equal(info.hasBoardInfo, true, label);
      assert.equal(info.board[0], 0x58, label);
      assert.equal(info.stamp1, stamp1, label);
      assert.equal(info.stamp2, 0x55667788, label);
      assert.equal(board.lastCode, '1234', label);
    }
  }
});
