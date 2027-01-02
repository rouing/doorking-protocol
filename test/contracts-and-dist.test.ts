import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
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
  EMPTY_RESTRICTED_CAPABILITIES,
  GATE_SETTING_KINDS,
  SOAP_CONN_TYPES,
  SYSTEM_FAMILIES,
  isClientConnType,
  isDirectConnType,
  isGateSettingKind,
  isSoapConnType,
  isSystemFamily,
  normalizeGateCapabilities,
  type GateCapabilities,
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

test('built dist/ exports load natively under Node 26 with rewritten .js specifiers', async () => {
  const distDir = new URL('../dist/', import.meta.url);
  const exists = await fs.access(distDir).then(
    () => true,
    () => false,
  );
  assert.equal(exists, true, 'Run npm run build before npm test so dist/ artifacts are verified');

  // eslint-disable-next-line security/detect-non-literal-fs-filename -- test reads this repo's package.json via import.meta.url
  const pkgRaw = await fs.readFile(new URL('../package.json', import.meta.url), 'utf8');
  type ExportTarget = string | { import: string; types: string };
  const pkg = JSON.parse(pkgRaw) as {
    exports: Record<string, ExportTarget>;
  };
  assert.equal(pkg.exports['./vectors/dormancy.json'], './vectors/dormancy.json');
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    if (typeof target === 'string') {
      const jsonUrl = new URL(target, new URL('../package.json', import.meta.url));
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- test reads JSON export declared in repo package.json
      const parsed = JSON.parse(await fs.readFile(jsonUrl, 'utf8')) as {
        contractVersion?: unknown;
        vectors?: unknown;
      };
      assert.equal(typeof parsed.contractVersion, 'string', `${subpath} needs contractVersion`);
      assert.equal(Array.isArray(parsed.vectors), true, `${subpath} needs vectors array`);
      continue;
    }
    const jsUrl = new URL(target.import, new URL('../package.json', import.meta.url));
    const dtsUrl = new URL(target.types, new URL('../package.json', import.meta.url));
    await fs.access(dtsUrl);
    // Runtime-selected export subpath from package.json; exercises built dist/ loading boundary.
    const mod = (await import(jsUrl.href)) as Record<string, unknown>;
    assert.ok(Object.keys(mod).length > 0, `Export ${subpath} should export runtime symbols`);
    if (subpath === '.') {
      assert.equal(typeof mod.normalizeGateCapabilities, 'function');
      assert.equal(typeof mod.settingDormancy, 'function');
      assert.equal(typeof mod.collectSettingDormancyNotes, 'function');
      assert.equal(Object.isFrozen(mod.EMPTY_RESTRICTED_CAPABILITIES), true);
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- test reads built dist/ entry declared in repo package.json
    const jsText = await fs.readFile(jsUrl, 'utf8');
    assert.equal(
      /\.ts['"]/.test(jsText),
      false,
      `${target.import} must not contain raw .ts relative import specifiers`,
    );
  }
});

test('EMPTY_RESTRICTED_CAPABILITIES is immutable and normalizeGateCapabilities fails closed', () => {
  assert.equal(Object.isFrozen(EMPTY_RESTRICTED_CAPABILITIES), true);
  assert.equal(Object.isFrozen(EMPTY_RESTRICTED_CAPABILITIES.allowedConnTypes), true);
  assert.equal(Object.isFrozen(EMPTY_RESTRICTED_CAPABILITIES.areaCodeModes), true);
  assert.equal(Object.isFrozen(EMPTY_RESTRICTED_CAPABILITIES.serialBauds), true);
  assert.throws(() => {
    (EMPTY_RESTRICTED_CAPABILITIES.allowedConnTypes as string[]).push('rs232');
  }, TypeError);

  assert.deepEqual(normalizeGateCapabilities(null), EMPTY_RESTRICTED_CAPABILITIES);
  assert.deepEqual(normalizeGateCapabilities(undefined), EMPTY_RESTRICTED_CAPABILITIES);
  assert.equal(normalizeGateCapabilities(undefined).liveRelaysReason, undefined);
  assert.equal(normalizeGateCapabilities(undefined).liveRelaysMessage, null);

  // systemFamily precedence: valid raw -> valid fallback -> EMPTY_RESTRICTED_CAPABILITIES.systemFamily.
  assert.equal(
    normalizeGateCapabilities({ systemFamily: 'series1812' }, 'series4e').systemFamily,
    'series1812',
  );
  assert.equal(
    normalizeGateCapabilities(
      { systemFamily: 'invalid' as GateCapabilities['systemFamily'] },
      'series4e',
    ).systemFamily,
    'series4e',
  );
  assert.equal(
    normalizeGateCapabilities(undefined, 'series99' as GateCapabilities['systemFamily'])
      .systemFamily,
    EMPTY_RESTRICTED_CAPABILITIES.systemFamily,
  );

  // Invalid fields fail closed to false / 0 / [].
  const corrupted = normalizeGateCapabilities({
    liveRelays: 'yes' as unknown as boolean,
    maxRelays: Number.NaN,
    builtInRelays: Number.POSITIVE_INFINITY,
    entryCodeDigits: '4' as unknown as number,
    allowedConnTypes: ['rs232', 'bogus'] as unknown as GateCapabilities['allowedConnTypes'],
    areaCodeModes: [10, 99, 255] as unknown as GateCapabilities['areaCodeModes'],
    serialBauds: [9600, Number.NaN, 19200, '38400'] as unknown as number[],
    liveRelaysReason: 'other' as unknown as GateCapabilities['liveRelaysReason'],
    liveRelaysMessage: 42 as unknown as string,
  });
  assert.equal(corrupted.liveRelays, false);
  assert.equal(corrupted.maxRelays, 0);
  assert.equal(corrupted.builtInRelays, 0);
  assert.equal(corrupted.entryCodeDigits, 0);
  assert.deepEqual(corrupted.allowedConnTypes, ['rs232']);
  assert.deepEqual(corrupted.areaCodeModes, [10, 255]);
  assert.deepEqual(corrupted.serialBauds, [9600, 19200]);
  assert.equal(corrupted.liveRelaysReason, undefined);
  assert.equal(corrupted.liveRelaysMessage, null);

  // Fresh array copies never alias input arrays or EMPTY_RESTRICTED_CAPABILITIES.
  const srcConn: GateCapabilities['allowedConnTypes'] = ['network_tcp'];
  const srcAreas: GateCapabilities['areaCodeModes'] = [10];
  const srcBauds = [19200];
  const copy = normalizeGateCapabilities({
    allowedConnTypes: srcConn,
    areaCodeModes: srcAreas,
    serialBauds: srcBauds,
    liveRelaysReason: 'connection',
    liveRelaysMessage: 'Use serial',
  });
  assert.notEqual(copy.allowedConnTypes, srcConn);
  assert.notEqual(copy.areaCodeModes, srcAreas);
  assert.notEqual(copy.serialBauds, srcBauds);
  assert.equal(copy.liveRelaysReason, 'connection');
  assert.equal(copy.liveRelaysMessage, 'Use serial');
  srcConn.push('rs232');
  srcAreas.push(255);
  srcBauds.push(9600);
  assert.deepEqual(copy.allowedConnTypes, ['network_tcp']);
  assert.deepEqual(copy.areaCodeModes, [10]);
  assert.deepEqual(copy.serialBauds, [19200]);
  assert.notEqual(
    normalizeGateCapabilities(null).allowedConnTypes,
    EMPTY_RESTRICTED_CAPABILITIES.allowedConnTypes,
  );

  // Negative/fractional counts, invalid entryCodeDigits, and non-positive/fractional serialBauds fail closed.
  const bounds = normalizeGateCapabilities({
    maxRelays: -3,
    builtInRelays: 1.5,
    maxDirectorySlots: -10,
    imageSizeBytes: 128.25,
    entryCodeDigits: 99,
    serialBauds: [0, -1, 9600.5, 9600],
  });
  assert.equal(bounds.maxRelays, 0);
  assert.equal(bounds.builtInRelays, 0);
  assert.equal(bounds.maxDirectorySlots, 0);
  assert.equal(bounds.imageSizeBytes, 0);
  assert.equal(bounds.entryCodeDigits, 0);
  assert.deepEqual(bounds.serialBauds, [9600]);
  assert.equal(normalizeGateCapabilities({ entryCodeDigits: 4 }).entryCodeDigits, 4);
  assert.equal(normalizeGateCapabilities({ entryCodeDigits: 5 }).entryCodeDigits, 5);

  // DK Cloud capability flags fail closed (strict === true).
  assert.equal(EMPTY_RESTRICTED_CAPABILITIES.supportsDkCloud, false);
  assert.equal(EMPTY_RESTRICTED_CAPABILITIES.supportsLocalSerialSend, false);
  assert.equal(normalizeGateCapabilities({ supportsDkCloud: true }).supportsDkCloud, true);
  assert.equal(
    normalizeGateCapabilities({ supportsLocalSerialSend: true }).supportsLocalSerialSend,
    true,
  );
  const cloudCorrupted = normalizeGateCapabilities({
    supportsDkCloud: 'true' as unknown as boolean,
    supportsLocalSerialSend: 1 as unknown as boolean,
  });
  assert.equal(cloudCorrupted.supportsDkCloud, false);
  assert.equal(cloudCorrupted.supportsLocalSerialSend, false);
});

test('packed tarball excludes runtime-globals.d.ts, dist/*.js has zero Node imports, dist/*.d.ts stays isolated, and TS 7 consumer smoke passes in browser and Node profiles', async () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- reads this repo's package.json via import.meta.url
  const pkgRaw = await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8');
  type ExportTarget = string | { import: string; types: string };
  const pkg = JSON.parse(pkgRaw) as {
    name: string;
    sideEffects?: boolean;
    exports: Record<string, ExportTarget>;
  };
  assert.equal(pkg.sideEffects, false);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dk-proto-smoke-'));
  try {
    // `npm publish --dry-run` exports npm_config_dry_run to prepublishOnly; this pack must still write its tarball.
    const tarballName = execFileSync(
      'npm',
      ['pack', '--silent', '--dry-run=false', '--pack-destination', tmpDir],
      { cwd: repoRoot, encoding: 'utf8' },
    ).trim();
    const tarballPath = path.join(tmpDir, tarballName);
    const listOut = execFileSync('tar', ['-tzf', tarballPath], { encoding: 'utf8' });
    const entries = new Set(listOut.trim().split('\n'));
    assert.equal(
      entries.has('package/src/runtime-globals.d.ts'),
      false,
      'build-only src/runtime-globals.d.ts must not be published in the tarball',
    );
    assert.equal(entries.has('package/src/index.ts'), true, 'src/ must be included for sourcemaps');
    for (const target of Object.values(pkg.exports)) {
      const files = typeof target === 'string' ? [target] : [target.import, target.types];
      for (const rel of files) {
        const tarEntry = `package/${rel.replace(/^\.\//, '')}`;
        assert.equal(entries.has(tarEntry), true, `Missing exported file in tarball: ${tarEntry}`);
      }
    }
    assert.equal(
      entries.has('package/vectors/dormancy.json'),
      true,
      'vectors/dormancy.json must be included in the packed tarball',
    );

    const pkgDir = path.join(tmpDir, 'consumer', 'node_modules', '@rouing', 'doorking-protocol');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- creates isolated mkdtemp directory for unpacked tarball
    await fs.mkdir(pkgDir, { recursive: true });
    execFileSync('tar', ['-xzf', tarballPath, '--strip-components=1', '-C', pkgDir]);

    // Ensure emitted .d.ts files never reference runtime-globals and dist/*.js has zero Node-only imports.
    const specifierRe =
      /(?:\b(?:from|import)\s*['"]([^'"]+)['"]|\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\))/g;
    const distDir = path.join(pkgDir, 'dist');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- lists unpacked dist/ directory in mkdtemp
    const distFiles = await fs.readdir(distDir);
    for (const file of distFiles) {
      if (!file.endsWith('.d.ts') && !file.endsWith('.js')) continue;
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- scans temporary unpacked dist/ directory
      const content = await fs.readFile(path.join(distDir, file), 'utf8');
      if (file.endsWith('.d.ts')) {
        assert.equal(
          content.includes('runtime-globals'),
          false,
          `dist/${file} must not reference build-only runtime-globals.d.ts`,
        );
        continue;
      }
      for (const match of content.matchAll(specifierRe)) {
        const spec = match[1] ?? match[2] ?? '';
        assert.equal(
          isBuiltin(spec),
          false,
          `dist/${file} must not import Node-only builtin module "${spec}"`,
        );
      }
    }

    const consumerDir = path.join(tmpDir, 'consumer');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- writes ESM consumer package.json inside mkdtemp
    await fs.writeFile(
      path.join(consumerDir, 'package.json'),
      JSON.stringify({ name: 'consumer-smoke', private: true, type: 'module' }, null, 2),
    );
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- writes consumer smoke file inside mkdtemp
    await fs.writeFile(
      path.join(consumerDir, 'check.ts'),
      [
        'import {',
        '  ProtocolError,',
        '  Series1812Error,',
        '  Series30Error,',
        '  collectSettingDormancyNotes,',
        '  pullResidents1812,',
        '  pullResidentsImage,',
        '  settingDormancy,',
        '  type ByteStream,',
        '  type CloudConflictItem,',
        '  type CloudRecoveryAction,',
        '  type DormantNote,',
        '  type DormantReasonCode,',
        '  type DormantScope,',
        '  type GateInfo,',
        '  type Job,',
        '  type JobErrorCode,',
        '  type JobSendResult,',
        '  type SendBlocker,',
        '  type SendChange,',
        '  type Series30ErrorCode,',
        '  type SettingDormancy,',
        '  type SettingDormancyContext,',
        '  type StreamFactory,',
        "} from '@rouing/doorking-protocol';",
        "import { settingDormancy as settingDormancySubpath } from '@rouing/doorking-protocol/dormancy';",
        "import type { ByteStream as S30ByteStream } from '@rouing/doorking-protocol/series30';",
        "import dormancyVectors from '@rouing/doorking-protocol/vectors/dormancy.json' with { type: 'json' };",
        'const factory: StreamFactory = async (signal?: AbortSignal) => {',
        '  const stream: ByteStream = {',
        '    read: async (_n, _ms, _s) => new Uint8Array(0),',
        '    write: async (_d, _s) => {},',
        '    drain: async (_ms) => {},',
        '    close: async () => {},',
        '  };',
        '  void signal;',
        '  return stream;',
        '};',
        'const _same: S30ByteStream = null as unknown as ByteStream;',
        "const _err: ProtocolError = new Series30Error('x', false, 'ABORTED');",
        "const _err2: ProtocolError = new Series1812Error('y', true);",
        'type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;',
        "const _conflictKeys: Equal<keyof CloudConflictItem, 'kind' | 'directoryCode' | 'fields'> = true;",
        "const _conflictKinds: Equal<CloudConflictItem['kind'], 'resident' | 'vendor' | 'card' | 'setting' | 'schedule'> = true;",
        "const _conflictBlank: CloudConflictItem = { kind: 'resident', directoryCode: '', fields: ['phone'] };",
        "const _conflictNoCode: CloudConflictItem = { kind: 'setting', fields: ['talkTime'] };",
        "const _recoveries: Equal<CloudRecoveryAction, 'overwrite' | 'retry' | 'repair_in_portal' | 'check_pull'> = true;",
        "const _errorCodes: Equal<JobErrorCode, 'BOARD_CHANGED_OUT_OF_BAND' | 'LOCAL_RELAY_UNCONFIRMED' | 'CLOUD_STATE_CONFLICT' | 'CLOUD_PARTIAL_APPLY' | 'CLOUD_TRANSMIT_UNKNOWN'> = true;",
        "const _sendResults: Equal<JobSendResult, 'sent' | 'earlierSendArrived' | 'earlierSendArrivedChangesLeft' | 'stoppedBeforeSend'> = true;",
        "const _job: Pick<Job, 'recovery' | 'conflicts' | 'sendResult' | 'accountFenceUntil'> = { recovery: 'retry', conflicts: [_conflictBlank], sendResult: 'sent', accountFenceUntil: '2027-01-01T12:00:00Z' };",
        "const _overlay: Pick<GateInfo, 'dkCloudEnabled'> = { dkCloudEnabled: true };",
        "const _blockerSources: Equal<SendBlocker['source'], 'board_profile' | 'dk_cloud'> = true;",
        "const _blockerChange: Equal<NonNullable<SendBlocker['change']>, SendChange> = true;",
        "const _blocker: SendBlocker = { source: 'board_profile', code: 'X', message: 'm' };",
        "const _s30Codes: Equal<Series30ErrorCode, 'BOARD_CHANGED_OUT_OF_BAND' | 'ABORTED' | 'UNSUPPORTED_FIRMWARE_TAIL'> = true;",
        'const _dormancyFn: typeof settingDormancy = settingDormancySubpath;',
        "const _scope: DormantScope = 'setting';",
        "const _reason: DormantReasonCode = 'PARENT_DISABLED';",
        "const _dormant: SettingDormancy = { code: _reason, extent: 'partial', controlledBy: 'apbMode', reason: 'r', dormantRelays: [11] };",
        "const _note: DormantNote = { scope: _scope, code: _reason, key: 'apb', label: 'APB', message: 'm', keys: ['apbRelaysIn'] };",
        'const _ctx: SettingDormancyContext | null = null;',
        'const _vecVer: string = dormancyVectors.contractVersion;',
        'void [_same, _err, _err2, _conflictKeys, _conflictKinds, _conflictBlank, _conflictNoCode, _recoveries, _errorCodes, _sendResults, _job, _overlay, _blockerSources, _blockerChange, _blocker, _s30Codes, _dormancyFn, _dormant, _note, _ctx, _vecVer, collectSettingDormancyNotes, pullResidents1812, pullResidentsImage, factory];',
        '',
      ].join('\n'),
    );

    const tscBin = path.join(repoRoot, 'node_modules', '.bin', 'tsc');
    const typesDir = path.join(repoRoot, 'node_modules', '@types');
    const profiles = [
      {
        name: 'browser',
        tsconfig: {
          compilerOptions: {
            target: 'es2024',
            module: 'nodenext',
            moduleResolution: 'nodenext',
            lib: ['es2024', 'dom'],
            types: [],
            strict: true,
            resolveJsonModule: true,
            noEmit: true,
          },
          include: ['check.ts'],
        },
      },
      {
        name: 'node',
        tsconfig: {
          compilerOptions: {
            target: 'es2024',
            module: 'nodenext',
            moduleResolution: 'nodenext',
            lib: ['es2024'],
            types: ['node'],
            typeRoots: [typesDir],
            strict: true,
            resolveJsonModule: true,
            noEmit: true,
          },
          include: ['check.ts'],
        },
      },
    ];

    for (const profile of profiles) {
      const cfgPath = path.join(consumerDir, `tsconfig.${profile.name}.json`);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- writes smoke tsconfig inside mkdtemp
      await fs.writeFile(cfgPath, JSON.stringify(profile.tsconfig, null, 2));
      execFileSync(tscBin, ['-p', cfgPath], { cwd: consumerDir, stdio: 'pipe' });
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
