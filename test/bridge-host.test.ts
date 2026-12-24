import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BRIDGE_HOST_MAX_LEN,
  BRIDGE_URL_HOST_MAX,
  BRIDGE_WS_PATH,
  extractBridgeHostFromWssUrl,
  hostOf,
  isValidBridgeHost,
  isValidBridgeWssUrl,
  parseBridgeAuthority,
} from '../src/bridge-host.ts';

test('parseBridgeAuthority & isValidBridgeHost enforce DC-1 length, port, and character bounds', () => {
  assert.equal(BRIDGE_WS_PATH, '/api/bridge/v1');
  assert.equal(BRIDGE_URL_HOST_MAX, 128);
  assert.equal(BRIDGE_HOST_MAX_LEN, 131);

  assert.equal(parseBridgeAuthority('Bridge.Example.TEST'), 'bridge.example.test');
  assert.equal(parseBridgeAuthority('bridge.example.test.'), 'bridge.example.test');
  assert.equal(parseBridgeAuthority('bridge.example.test:443'), 'bridge.example.test');
  assert.equal(parseBridgeAuthority('bridge.example.test.:443'), 'bridge.example.test');
  assert.equal(isValidBridgeHost('bridge.example.test'), true);

  // Bare host must be < 128 bytes BEFORE trailing FQDN dot strip (firmware DKS_URL_HOST_MAX = 128).
  const maxBare = `${'a'.repeat(122)}.test`; // 127 bytes
  assert.equal(maxBare.length, 127);
  assert.equal(isValidBridgeHost(maxBare), true);
  assert.equal(isValidBridgeHost(`${maxBare}:443`), true); // 131 bytes
  assert.equal(isValidBridgeHost(`${maxBare}.`), false); // 128 bytes before strip
  assert.equal(isValidBridgeHost(`${'a'.repeat(123)}.test`), false); // 128 bytes

  // Reject schemes, paths, non-443 ports, userinfo, control chars, double dots, leading/trailing hyphens.
  for (const bad of [
    '',
    'wss://bridge.example.test/api/bridge/v1',
    'bridge.example.test:8443',
    'bridge.example.test:80',
    'bridge.example.test/path',
    'bridge.example.test?a=1',
    'bridge.example.test#frag',
    'user@bridge.example.test',
    'bridge..example.test',
    '-bridge.example.test',
    'bridge.example.test-',
    'bridge example.test',
    'bridge\n.example.test',
  ]) {
    assert.equal(isValidBridgeHost(bad), false, `expected ${JSON.stringify(bad)} to be rejected`);
  }
});

test('extractBridgeHostFromWssUrl, isValidBridgeWssUrl, and hostOf normalize valid inputs cleanly', () => {
  assert.equal(
    extractBridgeHostFromWssUrl('wss://Bridge.Example.TEST/api/bridge/v1'),
    'bridge.example.test',
  );
  assert.equal(
    extractBridgeHostFromWssUrl('wss://bridge.example.test:443/api/bridge/v1'),
    'bridge.example.test',
  );
  assert.equal(isValidBridgeWssUrl('wss://bridge.example.test/api/bridge/v1'), true);
  assert.equal(isValidBridgeWssUrl('https://bridge.example.test/api/bridge/v1'), false);
  assert.equal(isValidBridgeWssUrl('wss://bridge.example.test/wrong'), false);
  assert.equal(isValidBridgeWssUrl('wss://bridge.example.test/api/bridge/v1?x=1'), false);

  assert.equal(hostOf(''), '');
  assert.equal(hostOf('  '), '');
  assert.equal(hostOf('wss://Bridge.Example.TEST/api/bridge/v1'), 'bridge.example.test');
  assert.equal(hostOf('Bridge.Example.TEST:443'), 'bridge.example.test');
  assert.equal(hostOf('https://gate.example.test:8443/path'), 'gate.example.test:8443');
  assert.equal(hostOf('ftp://gate.example.test/path'), '');
});
