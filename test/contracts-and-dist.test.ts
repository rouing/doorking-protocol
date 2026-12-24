import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import {
  DATA1812_BLOCK_COUNT,
  DATA1812_BLOCK_SIZE,
  DATA1812_SIZE,
  MAX_CARD_NUMBER,
  MIN_CARD_NUMBER,
  TROUBLESHOOTING_OFFSET,
  TROUBLESHOOTING_SIZE,
  VERIFY_IGNORE_1812,
} from '../src/board-1812.ts';
import {
  CLIENT_CONN_TYPES,
  CONN_TYPES,
  DIRECT_CONN_TYPES,
  GATE_SETTING_KINDS,
  SOAP_CONN_TYPES,
  SYSTEM_FAMILIES,
  isClientConnType,
  isDirectConnType,
  isGateSettingKind,
  isSoapConnType,
  isSystemFamily,
} from '../src/contracts.ts';
import { checkAborted, concatBytes, hexByte, sleepAbortable } from '../src/stream-utils.ts';

test('contracts guards partition CONN_TYPES and validate SYSTEM_FAMILIES', () => {
  assert.deepEqual(
    [...SOAP_CONN_TYPES, ...DIRECT_CONN_TYPES, ...CLIENT_CONN_TYPES],
    [...CONN_TYPES],
  );
  for (const conn of SOAP_CONN_TYPES) {
    assert.equal(isSoapConnType(conn), true);
    assert.equal(isDirectConnType(conn), false);
    assert.equal(isClientConnType(conn), false);
  }
  for (const conn of DIRECT_CONN_TYPES) {
    assert.equal(isDirectConnType(conn), true);
    assert.equal(isSoapConnType(conn), false);
    assert.equal(isClientConnType(conn), false);
  }
  for (const conn of CLIENT_CONN_TYPES) {
    assert.equal(isClientConnType(conn), true);
    assert.equal(isSoapConnType(conn), false);
    assert.equal(isDirectConnType(conn), false);
  }
  assert.equal(isDirectConnType('unknown'), false);
  assert.equal(isSoapConnType(null), false);
  assert.equal(isClientConnType(undefined), false);
  for (const family of SYSTEM_FAMILIES) assert.equal(isSystemFamily(family), true);
  assert.equal(isSystemFamily('series99'), false);
  for (const kind of GATE_SETTING_KINDS) assert.equal(isGateSettingKind(kind), true);
  for (const expected of ['time', 'monthDay', 'bitMask', 'floorMask']) {
    assert.equal(isGateSettingKind(expected), true);
  }
  assert.equal(isGateSettingKind('unknownKind'), false);
});

test('board-1812 geometry constants are consistent and browser-safe', () => {
  assert.equal(DATA1812_BLOCK_COUNT * DATA1812_BLOCK_SIZE, DATA1812_SIZE);
  assert.deepEqual(VERIFY_IGNORE_1812, [
    [TROUBLESHOOTING_OFFSET, TROUBLESHOOTING_OFFSET + TROUBLESHOOTING_SIZE],
  ]);
  assert.equal(MIN_CARD_NUMBER, 0);
  assert.equal(MAX_CARD_NUMBER, 65405);
});

test('stream-utils hexByte, concatBytes, checkAborted, and sleepAbortable behave cleanly', async () => {
  assert.equal(hexByte(0x0a), '0x0a');
  assert.equal(hexByte(0xff), '0xff');
  assert.deepEqual(
    [...concatBytes([Uint8Array.of(1, 2), new Uint8Array(0), Uint8Array.of(3)])],
    [1, 2, 3],
  );

  const active = new AbortController();
  assert.doesNotThrow(() => checkAborted(active.signal, () => new Error('aborted')));
  await sleepAbortable(1, active.signal, () => new Error('aborted'));

  active.abort();
  assert.throws(
    () => checkAborted(active.signal, () => new Error('already aborted')),
    /already aborted/,
  );
  await assert.rejects(
    () => sleepAbortable(500, active.signal, () => new Error('already aborted')),
    /already aborted/,
  );

  const mid = new AbortController();
  setTimeout(() => mid.abort(), 5);
  await assert.rejects(
    () => sleepAbortable(500, mid.signal, () => new Error('mid abort')),
    /mid abort/,
  );
});

test('built dist/ exports load natively under Node 24 with rewritten .js specifiers', async () => {
  const distDir = new URL('../dist/', import.meta.url);
  const exists = await fs.access(distDir).then(
    () => true,
    () => false,
  );
  assert.equal(exists, true, 'Run npm run build before npm test so dist/ artifacts are verified');

  // eslint-disable-next-line security/detect-non-literal-fs-filename -- test reads this repo's package.json via import.meta.url
  const pkgRaw = await fs.readFile(new URL('../package.json', import.meta.url), 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    exports: Record<string, { import: string; types: string }>;
  };
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    const jsUrl = new URL(target.import, new URL('../package.json', import.meta.url));
    const dtsUrl = new URL(target.types, new URL('../package.json', import.meta.url));
    await fs.access(dtsUrl);
    // Runtime-selected export subpath from package.json; exercises built dist/ loading boundary.
    const mod = (await import(jsUrl.href)) as Record<string, unknown>;
    assert.ok(Object.keys(mod).length > 0, `Export ${subpath} should export runtime symbols`);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- test reads built dist/ entry declared in repo package.json
    const jsText = await fs.readFile(jsUrl, 'utf8');
    assert.equal(
      /\.ts['"]/.test(jsText),
      false,
      `${target.import} must not contain raw .ts relative import specifiers`,
    );
  }
});
