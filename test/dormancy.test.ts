import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EMPTY_RESTRICTED_CAPABILITIES,
  normalizeGateCapabilities,
  type GateCapabilities,
  type SystemFamily,
} from '../src/contracts.ts';
import {
  collectSettingDormancyNotes,
  settingDormancy,
  type SettingDormancy,
  type SettingDormancyContext,
} from '../src/dormancy.ts';
import dormancyVectors from '@rouing/doorking-protocol/vectors/dormancy.json' with { type: 'json' };

interface VectorExpected {
  code: SettingDormancy['code'];
  extent: SettingDormancy['extent'];
  controlledBy: string;
  storedValue?: string;
  dormantRelays?: number[];
}

interface DormancyVector {
  id: string;
  description: string;
  key: string;
  context: {
    systemFamily: SystemFamily;
    settings: Record<string, string>;
    capabilities: Partial<GateCapabilities>;
    prefs?: SettingDormancyContext['prefs'];
    portalAntiPassBackEnabled?: boolean;
  };
  expected: VectorExpected | null;
}

const ALL_CAPS: GateCapabilities = normalizeGateCapabilities({
  systemFamily: 'series30',
  supportsRelay0: true,
  supportsSecurityLevels: true,
  supportsApb: true,
  supportsElevators: true,
  supportsOutsideLineDigit: true,
  supportsTracker: true,
});

const S1812_CAPS: GateCapabilities = normalizeGateCapabilities({
  systemFamily: 'series1812',
  supportsCallForward: true,
  supportsDnd: true,
  supportsBoardEmail: true,
});

test('shared @rouing/doorking-protocol/vectors/dormancy.json has contractVersion, covers required keys/families, and every vector matches settingDormancy', () => {
  assert.equal(dormancyVectors.contractVersion, '1.7.0');
  const vectors = dormancyVectors.vectors as unknown as readonly DormancyVector[];

  const coveredKeys = new Set(vectors.map((v) => v.key));
  const coveredFamilies = new Set(vectors.map((v) => v.context.systemFamily));
  for (const family of ['series30', 'series4e', 'series1812'] as const) {
    assert.equal(coveredFamilies.has(family), true, `missing vector family: ${family}`);
  }
  for (const requiredKey of [
    'relay0Time',
    'relay0ToneMomentary',
    'relay0ToneHold',
    'relay0ToneRelease',
    'relay0ToneHold1Hr',
    'relay0EntryCodeRangeFrom',
    'relay0EntryCodeRangeTo',
    'relay0Elevators',
    'holdOpenRelay0',
    'relayPostalSwitch',
    'relayRotaryDial9',
    'apbMode',
    'apbRelaysIn',
    'apbRelaysOut',
    'apbCounterReset',
    'apbResyncList',
    'apbScheduleDays',
    'apbScheduleTime',
    'facilityCode1',
    'facilityCode10',
    'outsideLineDigit',
    'holidaysForSecurity',
    'holiday1',
    'holiday32',
    'elevator1Time',
    'elevator8Elevators',
    'holdOpen1Begin',
    'holdOpenRelay18',
    'relay18Elevators',
    'sec2tz1Relays',
    'sec30tz4Begin',
    'relay1Time',
    'relay2Time',
    'timeZone4Relays',
    'holdOpen1Time',
    'holdOpen4Relays',
    'dndTime',
    'callForwardName',
    'callForwardTime',
    'emailSmtp',
    'emailGmtOffset',
    'dslUserId',
    'notifyTx00',
    'notifyTx34',
    'devNotify20',
  ]) {
    assert.equal(coveredKeys.has(requiredKey), true, `missing required vector key: ${requiredKey}`);
  }

  const ids = new Set<string>();
  for (const vec of vectors) {
    assert.equal(ids.has(vec.id), false, `duplicate vector id: ${vec.id}`);
    ids.add(vec.id);

    const ctx: SettingDormancyContext = {
      systemFamily: vec.context.systemFamily,
      settings: vec.context.settings,
      capabilities: normalizeGateCapabilities(vec.context.capabilities, vec.context.systemFamily),
      ...(vec.context.prefs !== undefined ? { prefs: vec.context.prefs } : {}),
      ...(vec.context.portalAntiPassBackEnabled !== undefined
        ? { portalAntiPassBackEnabled: vec.context.portalAntiPassBackEnabled }
        : {}),
    };

    const actual = settingDormancy(vec.key, ctx);
    if (vec.expected === null) {
      assert.equal(actual, null, `vector ${vec.id}: expected null`);
      continue;
    }

    assert.ok(actual !== null, `vector ${vec.id}: expected dormancy result`);
    assert.equal(actual.code, vec.expected.code, `${vec.id}: code`);
    assert.equal(actual.extent, vec.expected.extent, `${vec.id}: extent`);
    assert.equal(actual.controlledBy, vec.expected.controlledBy, `${vec.id}: controlledBy`);
    assert.equal(actual.storedValue, vec.expected.storedValue, `${vec.id}: storedValue`);
    assert.deepEqual(actual.dormantRelays, vec.expected.dormantRelays, `${vec.id}: dormantRelays`);
    assert.ok(actual.reason.trim().length > 0, `${vec.id}: non-empty reason`);

    if (vec.key !== 'relay1Time' && vec.key !== 'relay2Time') {
      assert.equal(actual.storedValue, undefined, `${vec.id}: storedValue forbidden on ${vec.key}`);
    }
    if (vec.key.includes('EntryCodeRange')) {
      const rawVal = vec.context.settings[vec.key] ?? '';
      assert.equal(
        actual.reason.includes(rawVal),
        false,
        `${vec.id}: entry-code range must never appear in reason`,
      );
    }
  }
});

test('Series 30/4E Relay 0 exact key set (without relay0Mode) and capability gating', () => {
  const noRelay0Caps: GateCapabilities = { ...ALL_CAPS, supportsRelay0: false };
  const relay0Keys: Record<string, string> = {
    relay0Time: '5',
    relay0ToneMomentary: '9',
    relay0ToneHold: '8',
    relay0ToneRelease: '7',
    relay0ToneHold1Hr: '6',
    relay0EntryCodeRangeFrom: '1000',
    relay0EntryCodeRangeTo: '1999',
    relay0Elevators: '10000000',
    holdOpenRelay0: '10000000',
    relay0Mode: '1',
  };
  const ctx: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: relay0Keys,
    capabilities: noRelay0Caps,
  };

  for (const key of Object.keys(relay0Keys)) {
    const res = settingDormancy(key, ctx);
    if (key === 'relay0Mode') {
      assert.equal(res, null, 'relay0Mode is not a valid Series 30/4E key');
      continue;
    }
    assert.ok(res !== null, `${key} should be dormant when supportsRelay0 is false`);
    assert.equal(res.code, 'CAPABILITY_UNSUPPORTED');
    assert.equal(res.extent, 'whole');
    assert.equal(res.controlledBy, 'supportsRelay0');
    assert.deepEqual(res.dormantRelays, [0]);
    assert.equal(res.storedValue, undefined);
    assert.equal(res.reason.includes('1000'), false);
    assert.equal(res.reason.includes('1999'), false);
  }

  // Blank or zero relay0Time is not dormant.
  assert.equal(
    settingDormancy('relay0Time', {
      systemFamily: 'series30',
      settings: { relay0Time: '0' },
      capabilities: noRelay0Caps,
    }),
    null,
  );

  // When supportsRelay0 is false AND supportsElevators is false, supportsRelay0 takes priority on relay0Elevators.
  const neither = settingDormancy('relay0Elevators', {
    systemFamily: 'series30',
    settings: { relay0Elevators: '10000000' },
    capabilities: { ...ALL_CAPS, supportsRelay0: false, supportsElevators: false },
  });
  assert.equal(neither?.controlledBy, 'supportsRelay0');

  // outsideLineDigit gated by supportsOutsideLineDigit ('0' is a valid stored digit).
  const outLine = settingDormancy('outsideLineDigit', {
    systemFamily: 'series30',
    settings: { outsideLineDigit: '0' },
    capabilities: { ...ALL_CAPS, supportsOutsideLineDigit: false },
  });
  assert.equal(outLine?.code, 'CAPABILITY_UNSUPPORTED');
  assert.equal(outLine?.controlledBy, 'supportsOutsideLineDigit');
  assert.equal(
    settingDormancy('outsideLineDigit', {
      systemFamily: 'series30',
      settings: { outsideLineDigit: '' },
      capabilities: { ...ALL_CAPS, supportsOutsideLineDigit: false },
    }),
    null,
  );
});

test('Series 30/4E APB rules: capability, portal flag, raw zero, nested parents, siblings, and CSV partial relays', () => {
  // All 10 APB keys under !supportsApb.
  const apbSettings: Record<string, string> = {
    apbMode: 'Active',
    apbRelaysIn: '1,2',
    apbRelaysOut: '2',
    apbCounterEvery: '15 Mins',
    apbCounterReset: '0',
    apbResyncAll: 'Yes',
    apbResyncList: '1,2,,,',
    apbScheduleEnabled: 'Yes',
    apbScheduleDays: '1111111',
    apbScheduleTime: '08:00',
  };
  for (const key of Object.keys(apbSettings)) {
    const capRes = settingDormancy(key, {
      systemFamily: 'series30',
      settings: apbSettings,
      capabilities: { ...ALL_CAPS, supportsApb: false },
      portalAntiPassBackEnabled: false,
    });
    assert.equal(capRes?.code, 'CAPABILITY_UNSUPPORTED', `${key}: board cap beats portal cap`);

    const portalRes = settingDormancy(key, {
      systemFamily: 'series30',
      settings: apbSettings,
      capabilities: ALL_CAPS,
      portalAntiPassBackEnabled: false,
    });
    assert.equal(portalRes?.code, 'PORTAL_CAPABILITY_OFF', `${key}: portal cap off`);
  }

  // Nested APB parents when apbMode is Active.
  const activeApb: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: {
      apbMode: 'Active',
      apbCounterEvery: 'Off',
      apbCounterReset: '10',
      apbResyncAll: 'No',
      apbResyncList: '5,,,,',
      apbScheduleEnabled: 'No',
      apbScheduleDays: '1000000',
      apbScheduleTime: '06:00',
    },
    capabilities: ALL_CAPS,
  };
  assert.equal(settingDormancy('apbMode', activeApb), null);
  assert.equal(settingDormancy('apbCounterEvery', activeApb), null);
  assert.equal(settingDormancy('apbCounterReset', activeApb)?.controlledBy, 'apbCounterEvery');
  assert.equal(settingDormancy('apbResyncList', activeApb), null);
  assert.equal(settingDormancy('apbScheduleEnabled', activeApb), null);
  assert.equal(settingDormancy('apbScheduleDays', activeApb)?.controlledBy, 'apbScheduleEnabled');
  assert.equal(settingDormancy('apbScheduleTime', activeApb)?.controlledBy, 'apbScheduleEnabled');

  // Exact parent predicates (A1-4): unrecognized raw counter tokens and absent apbMode do not fabricate Off.
  for (const rawCounter of ['? (0x7)', '? (0x0)', '']) {
    assert.equal(
      settingDormancy('apbCounterReset', {
        systemFamily: 'series30',
        settings: { apbMode: 'Active', apbCounterEvery: rawCounter, apbCounterReset: '10' },
        capabilities: ALL_CAPS,
      }),
      null,
      `apbCounterEvery='${rawCounter}' must not mark apbCounterReset PARENT_DISABLED`,
    );
  }
  assert.equal(
    settingDormancy('apbRelaysIn', {
      systemFamily: 'series30',
      settings: { apbMode: '? (0x7)', apbRelaysIn: '1' },
      capabilities: ALL_CAPS,
    }),
    null,
  );
  assert.equal(
    settingDormancy('apbRelaysIn', {
      systemFamily: 'series30',
      settings: { apbRelaysIn: '1' },
      capabilities: ALL_CAPS,
    }),
    null,
  );

  // Mixed relay 0 unsupported + Tracker relays across all 5 Tracker states (A1-3).
  const mixedCases: Array<{
    name: string;
    relays: string;
    supportsTracker: boolean;
    tracker?: { enabled: boolean; tracker1: boolean; tracker2: boolean };
    expectedRelays: number[];
    expectedReason: string;
  }> = [
    {
      name: 'Tracker unsupported',
      relays: '0,11',
      supportsTracker: false,
      expectedRelays: [0, 11],
      expectedReason:
        'Relay 0 is not supported on this gate; Relay 11 requires Tracker expansion, which is not supported on this gate.',
    },
    {
      name: 'Tracker expansion off',
      relays: '0,11',
      supportsTracker: true,
      tracker: { enabled: false, tracker1: true, tracker2: true },
      expectedRelays: [0, 11],
      expectedReason:
        'Relay 0 is not supported on this gate; Relay 11 is inactive while Tracker expansion is off.',
    },
    {
      name: 'Tracker 1 off only',
      relays: '0,11',
      supportsTracker: true,
      tracker: { enabled: true, tracker1: false, tracker2: true },
      expectedRelays: [0, 11],
      expectedReason:
        'Relay 0 is not supported on this gate; Relay 11 is inactive while Tracker 1 (relays 11–18) is off.',
    },
    {
      name: 'Tracker 2 off only',
      relays: '0,3',
      supportsTracker: true,
      tracker: { enabled: true, tracker1: true, tracker2: false },
      expectedRelays: [0, 3],
      expectedReason:
        'Relay 0 is not supported on this gate; Relay 3 is inactive while Tracker 2 (relays 3–10) is off.',
    },
    {
      name: 'Both Tracker 1 and Tracker 2 off',
      relays: '0,3,11',
      supportsTracker: true,
      tracker: { enabled: true, tracker1: false, tracker2: false },
      expectedRelays: [0, 3, 11],
      expectedReason:
        'Relay 0 is not supported on this gate; Relays 3, 11 are inactive while Tracker 1 and Tracker 2 are off.',
    },
  ];
  for (const tc of mixedCases) {
    const mixed = settingDormancy('apbRelaysIn', {
      systemFamily: 'series30',
      settings: { apbMode: 'Active', apbRelaysIn: tc.relays },
      capabilities: { ...ALL_CAPS, supportsRelay0: false, supportsTracker: tc.supportsTracker },
      ...(tc.tracker ? { prefs: { tracker: tc.tracker } } : {}),
    });
    assert.equal(mixed?.code, 'CAPABILITY_UNSUPPORTED', tc.name);
    assert.equal(mixed?.extent, 'whole', tc.name);
    assert.equal(mixed?.controlledBy, 'supportsRelay0', tc.name);
    assert.deepEqual(mixed?.dormantRelays, tc.expectedRelays, tc.name);
    assert.equal(mixed?.reason, tc.expectedReason, tc.name);
  }
});

test('Series 30/4E Hold Open, Holidays, Security, Elevators, Facility, and Tracker-locked strike times', () => {
  // Facility codes: '0' is a valid stored code, '' is empty; parent never self-dormant.
  const facOff: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: { facilityEnabled: 'No', facilityCode1: '0', facilityCode2: '' },
    capabilities: ALL_CAPS,
  };
  assert.equal(settingDormancy('facilityEnabled', facOff), null);
  assert.equal(settingDormancy('facilityCode1', facOff)?.controlledBy, 'facilityEnabled');
  assert.equal(settingDormancy('facilityCode2', facOff), null);

  // Hold Open row completeness vs Hol holiday predicate.
  const holCtx: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: {
      holidaysForSecurity: 'No',
      holdOpenHolBegin: '08:00',
      holdOpenHolEnd: '',
      holdOpenHolDays: '',
      holdOpenRelay1: '00000001',
      holiday1: '07/04',
    },
    capabilities: ALL_CAPS,
  };
  assert.equal(settingDormancy('holiday1', holCtx), null);
  assert.equal(settingDormancy('holdOpenHolBegin', holCtx)?.code, 'SLOT_INAPPLICABLE');

  // Complete Hold Open row 1 with available relay 1 is active.
  const hoComplete: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: {
      holdOpen1Begin: '07:00',
      holdOpen1End: '19:00',
      holdOpen1Days: '0111110',
      holdOpenRelay1: '10000000',
    },
    capabilities: ALL_CAPS,
  };
  assert.equal(settingDormancy('holdOpen1Begin', hoComplete), null);
  assert.equal(settingDormancy('holdOpenRelay1', hoComplete), null);

  // Elevator keys (elevator1..8Time, elevator1..8Elevators, relay0..18Elevators) under !supportsElevators.
  const noElev: SettingDormancyContext = {
    systemFamily: 'series4e',
    settings: {
      elevator1Time: '5',
      elevator1Elevators: '10000000',
      relay1Elevators: '01000000',
      relay3Elevators: '00100000',
      relay11Elevators: '00010000',
    },
    capabilities: { ...ALL_CAPS, systemFamily: 'series4e', supportsElevators: false },
    prefs: { tracker: { enabled: false, tracker1: false, tracker2: false } },
  };
  for (const key of Object.keys(noElev.settings)) {
    const res = settingDormancy(key, noElev);
    assert.equal(res?.code, 'CAPABILITY_UNSUPPORTED', key);
    assert.equal(res?.controlledBy, 'supportsElevators', key);
  }

  // With supportsElevators true and Tracker off, relay3..18Elevators are TRACKER_OFF whole.
  const elevTrackerOff: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: { relay3Elevators: '00100000', relay11Elevators: '00010000' },
    capabilities: ALL_CAPS,
    prefs: { tracker: { enabled: true, tracker1: false, tracker2: false } },
  };
  assert.equal(
    settingDormancy('relay3Elevators', elevTrackerOff)?.controlledBy,
    'tracker.tracker2',
  );
  assert.deepEqual(settingDormancy('relay3Elevators', elevTrackerOff)?.dormantRelays, [3]);
  assert.equal(
    settingDormancy('relay11Elevators', elevTrackerOff)?.controlledBy,
    'tracker.tracker1',
  );
  assert.deepEqual(settingDormancy('relay11Elevators', elevTrackerOff)?.dormantRelays, [11]);

  // Security group under !supportsSecurityLevels also marks holidaysForSecurity and prevents it from enabling holidays.
  const noSec: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: {
      holidaysForSecurity: 'Yes',
      holiday1: '12/25',
      sec2tz1Begin: '08:00',
      sec2tz1Floors: '1',
    },
    capabilities: { ...ALL_CAPS, supportsSecurityLevels: false },
  };
  assert.equal(settingDormancy('holidaysForSecurity', noSec)?.code, 'CAPABILITY_UNSUPPORTED');
  assert.equal(settingDormancy('sec2tz1Begin', noSec)?.code, 'CAPABILITY_UNSUPPORTED');
  assert.equal(settingDormancy('sec2tz1Floors', noSec)?.code, 'CAPABILITY_UNSUPPORTED');
  assert.equal(settingDormancy('holiday1', noSec)?.code, 'PARENT_DISABLED');

  // Display keys never evaluated server-side.
  const dispCtx: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: { systemMessage: 'Welcome', displayLine1: 'Line 1' },
    capabilities: EMPTY_RESTRICTED_CAPABILITIES,
  };
  assert.equal(settingDormancy('systemMessage', dispCtx), null);
  assert.equal(settingDormancy('displayLine1', dispCtx), null);
});

test('Series 1812 parent switches, cross-family isolation, and secret suppression', () => {
  const ctx: SettingDormancyContext = {
    systemFamily: 'series1812',
    settings: {
      // Cross-family isolation: 1812 has facilityCode1 without facilityEnabled.
      facilityCode1: '42',
      // Time Zones 1..4
      timeZone1Active: 'No',
      timeZone1Time: '08:00-17:00',
      timeZone1Days: 'SMTWTFS',
      timeZone1Holiday: 'Yes',
      timeZone1Relays: '0,1',
      timeZone2Active: 'Yes',
      timeZone2Time: '08:00-17:00',
      // Hold Open 1..4
      holdOpen1Active: 'No',
      holdOpen1Time: '09:00-12:00',
      holdOpen1Days: '-M-W-F-',
      holdOpen1Holiday: 'Yes',
      holdOpen1Relays: '0',
      // Call Forward Off
      callForwardMode: '0',
      callForwardName: 'Office',
      callForwardNumber: '5550100',
      callForwardTime: '08:00-17:00',
      callForwardDays: 'SMTWTFS',
      callForwardHoliday: 'Yes',
      // DND Off
      dndEnabled: 'No',
      dndTime: '22:00-06:00',
      dndDays: 'SMTWTFS',
      dndHoliday: 'Yes',
      // Board Email disabled
      emailDisabled: '1',
      emailName: 'Gate',
      emailAddress: 'gate@example.com',
      emailSmtp: 'smtp.example.com',
      emailDns1: '192.0.2.1',
      emailSmtpPort: '587',
      emailGmtOffset: '-6',
      emailAuthEnabled: 'Yes',
      dslUserId: 'user@example.com',
      notifyTx00: 'Yes',
      notifyTx34: 'Yes',
      devNotify1: 'card:00001',
      devNotify20: 'access_code:01234',
      // Secrets
      masterCode: '9999',
      password: 'secret-password',
      dslPassword: 'secret-dsl-password',
    },
    capabilities: S1812_CAPS,
  };

  assert.equal(settingDormancy('facilityCode1', ctx), null);
  assert.equal(settingDormancy('timeZone1Active', ctx), null);
  assert.equal(settingDormancy('timeZone2Time', ctx), null);
  for (const key of ['timeZone1Time', 'timeZone1Days', 'timeZone1Holiday', 'timeZone1Relays']) {
    assert.equal(settingDormancy(key, ctx)?.controlledBy, 'timeZone1Active', key);
  }
  assert.equal(settingDormancy('holdOpen1Active', ctx), null);
  for (const key of ['holdOpen1Time', 'holdOpen1Days', 'holdOpen1Holiday', 'holdOpen1Relays']) {
    assert.equal(settingDormancy(key, ctx)?.controlledBy, 'holdOpen1Active', key);
  }
  assert.equal(settingDormancy('callForwardMode', ctx), null);
  for (const key of [
    'callForwardName',
    'callForwardNumber',
    'callForwardTime',
    'callForwardDays',
    'callForwardHoliday',
  ]) {
    assert.equal(settingDormancy(key, ctx)?.controlledBy, 'callForwardMode', key);
  }
  assert.equal(settingDormancy('dndEnabled', ctx), null);
  for (const key of ['dndTime', 'dndDays', 'dndHoliday']) {
    assert.equal(settingDormancy(key, ctx)?.controlledBy, 'dndEnabled', key);
  }
  assert.equal(settingDormancy('emailDisabled', ctx), null);
  for (const key of [
    'emailName',
    'emailAddress',
    'emailSmtp',
    'emailDns1',
    'emailSmtpPort',
    'emailGmtOffset',
    'emailAuthEnabled',
    'dslUserId',
    'notifyTx00',
    'notifyTx34',
    'devNotify1',
    'devNotify20',
  ]) {
    assert.equal(settingDormancy(key, ctx)?.controlledBy, 'emailDisabled', key);
  }
  for (const secret of ['masterCode', 'password', 'dslPassword']) {
    assert.equal(settingDormancy(secret, ctx), null);
  }

  // Call Forward Always ('1'): Name & Number active, Time/Days/Holiday dormant.
  const cfAlways: SettingDormancyContext = {
    systemFamily: 'series1812',
    settings: {
      callForwardMode: '1',
      callForwardName: 'Office',
      callForwardNumber: '5550100',
      callForwardTime: '08:00-17:00',
      callForwardDays: 'SMTWTFS',
      callForwardHoliday: 'Yes',
    },
    capabilities: S1812_CAPS,
  };
  assert.equal(settingDormancy('callForwardName', cfAlways), null);
  assert.equal(settingDormancy('callForwardNumber', cfAlways), null);
  for (const key of ['callForwardTime', 'callForwardDays', 'callForwardHoliday']) {
    assert.equal(settingDormancy(key, cfAlways)?.controlledBy, 'callForwardMode', key);
  }

  // Exact parent predicate (A1-4): absent callForwardMode does not fabricate Off.
  assert.equal(
    settingDormancy('callForwardName', {
      systemFamily: 'series1812',
      settings: { callForwardName: 'Office' },
      capabilities: S1812_CAPS,
    }),
    null,
  );

  // Emptiness rule (A1-6): '0' is empty for emailGmtOffset/emailSmtpPort and '0.0.0.0' for emailDns1.
  const emptyZeroEmail: SettingDormancyContext = {
    systemFamily: 'series1812',
    settings: {
      emailDisabled: '1',
      emailGmtOffset: '0',
      emailSmtpPort: '0',
      emailDns1: '0.0.0.0',
    },
    capabilities: S1812_CAPS,
  };
  assert.equal(settingDormancy('emailGmtOffset', emptyZeroEmail), null);
  assert.equal(settingDormancy('emailSmtpPort', emptyZeroEmail), null);
  assert.equal(settingDormancy('emailDns1', emptyZeroEmail), null);

  // Note grouping uses callForwardMode directly, not prose parsing (A1-14).
  const cfAlwaysNotes = collectSettingDormancyNotes(cfAlways);
  assert.equal(cfAlwaysNotes.length, 1);
  assert.equal(cfAlwaysNotes[0]?.key, 'callForwardSchedule');
  const cfOffNotes = collectSettingDormancyNotes({
    systemFamily: 'series1812',
    settings: { callForwardMode: '0', callForwardName: 'Office', callForwardTime: '08:00-17:00' },
    capabilities: S1812_CAPS,
  });
  assert.equal(cfOffNotes.length, 1);
  assert.equal(cfOffNotes[0]?.key, 'callForward');
});

test('collectSettingDormancyNotes deduplicates groups, omits secrets/entry-code ranges, and skips zero locked strike time', () => {
  const ctx: SettingDormancyContext = {
    systemFamily: 'series30',
    settings: {
      masterCode: '8888',
      facilityEnabled: 'No',
      facilityCode1: '10',
      facilityCode2: '20',
      facilityCode3: '',
      relay0EntryCodeRangeFrom: '4321',
      relay0EntryCodeRangeTo: '4399',
      relay1Time: '7',
      relay2Time: '0',
      apbMode: 'Active',
      apbRelaysIn: '1,11',
    },
    capabilities: { ...ALL_CAPS, supportsRelay0: false },
    prefs: { tracker: { enabled: true, tracker1: true, tracker2: true } },
  };

  const notes = collectSettingDormancyNotes(ctx);
  const byKey = new Map(notes.map((n) => [n.key, n]));

  assert.equal(byKey.has('facilityCodes'), true);
  assert.deepEqual(byKey.get('facilityCodes')?.keys, ['facilityCode1', 'facilityCode2']);

  assert.equal(byKey.has('relay0'), true);
  assert.deepEqual(byKey.get('relay0')?.keys, [
    'relay0EntryCodeRangeFrom',
    'relay0EntryCodeRangeTo',
  ]);

  // relay1Time has storedValue '7' -> included; relay2Time is '0' -> omitted from notes.
  assert.equal(byKey.has('relay1Time'), true);
  assert.equal(byKey.get('relay1Time')?.message.includes('7s'), true);
  assert.equal(byKey.has('relay2Time'), false);

  // apbRelaysIn has relay 11 active because tracker1 is true -> no apbRelays note.
  assert.equal(byKey.has('apbRelays'), false);

  // Verify zero leakage of secrets or entry-code range values anywhere in serialized notes.
  const serialized = JSON.stringify(notes);
  assert.equal(serialized.includes('8888'), false);
  assert.equal(serialized.includes('4321'), false);
  assert.equal(serialized.includes('4399'), false);

  // options.keys scopes evaluation and deduplicates duplicate keys.
  const scoped = collectSettingDormancyNotes(ctx, {
    keys: ['facilityCode1', 'facilityCode1', 'masterCode'],
  });
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0]?.key, 'facilityCodes');
  assert.deepEqual(scoped[0]?.keys, ['facilityCode1']);
});

test('collectSettingDormancyNotes uses neutral group summary for multi-row incomplete Security and Hold Open schedules (A1-2)', () => {
  // Two Security rows incomplete for different reasons (sec2tz1 missing days, sec5tz3 missing times).
  const multiSec = collectSettingDormancyNotes({
    systemFamily: 'series30',
    settings: {
      sec2tz1Begin: '08:00',
      sec2tz1End: '17:00',
      sec2tz1Days: '',
      sec2tz1Relays: '0100000000000000000',
      sec5tz3Begin: '',
      sec5tz3End: '',
      sec5tz3Days: '1111111',
      sec5tz3Floors: '1,2',
    },
    capabilities: ALL_CAPS,
  });
  assert.equal(multiSec.length, 1);
  assert.equal(multiSec[0]?.key, 'securitySchedules');
  assert.equal(
    multiSec[0]?.message,
    '5 Security schedule settings are in 2 incomplete rows (stored, not in use).',
  );

  // Single incomplete Security row keeps its specific row reason.
  const singleSec = collectSettingDormancyNotes({
    systemFamily: 'series30',
    settings: {
      sec2tz1Begin: '08:00',
      sec2tz1End: '17:00',
      sec2tz1Days: '',
    },
    capabilities: ALL_CAPS,
  });
  assert.equal(singleSec.length, 1);
  assert.equal(singleSec[0]?.message, 'Security level 2 TZ1 is incomplete (missing days).');

  // Two Hold Open rows incomplete for different reasons (row 1 missing days, row 3 missing times & relay).
  const multiHo = collectSettingDormancyNotes({
    systemFamily: 'series30',
    settings: {
      holdOpen1Begin: '08:00',
      holdOpen1End: '17:00',
      holdOpen1Days: '',
      holdOpenRelay1: '10000000',
      holdOpen3Days: '0111110',
    },
    capabilities: ALL_CAPS,
  });
  assert.equal(multiHo.length, 1);
  assert.equal(multiHo[0]?.key, 'holdOpenSchedules');
  assert.equal(
    multiHo[0]?.message,
    '3 Hold Open schedule settings are in 2 incomplete rows (stored, not in use).',
  );

  // Single incomplete Hold Open row keeps its specific row reason.
  const singleHo = collectSettingDormancyNotes({
    systemFamily: 'series30',
    settings: {
      holdOpen1Begin: '08:00',
      holdOpen1End: '17:00',
      holdOpen1Days: '',
      holdOpenRelay1: '10000000',
    },
    capabilities: ALL_CAPS,
  });
  assert.equal(singleHo.length, 1);
  assert.equal(singleHo[0]?.message, 'Hold Open row 1 is incomplete (missing days).');

  // Exact missing-time wording for begin-only, end-only, and neither-present on Security & Hold Open (A2-1).
  const timeCases: Array<{
    name: string;
    begin: string;
    end: string;
    querySuffix: 'Begin' | 'End' | 'Days';
    expectedMissing: string;
  }> = [
    {
      name: 'begin only',
      begin: '08:00',
      end: '',
      querySuffix: 'Begin',
      expectedMissing: '(missing end time)',
    },
    {
      name: 'end only',
      begin: '',
      end: '17:00',
      querySuffix: 'End',
      expectedMissing: '(missing begin time)',
    },
    {
      name: 'neither time',
      begin: '',
      end: '',
      querySuffix: 'Days',
      expectedMissing: '(missing begin and end times)',
    },
  ];
  for (const tc of timeCases) {
    const secCtx: SettingDormancyContext = {
      systemFamily: 'series30',
      settings: {
        sec2tz1Begin: tc.begin,
        sec2tz1End: tc.end,
        sec2tz1Days: '1111111',
        sec2tz1Relays: '0100000000000000000',
      },
      capabilities: ALL_CAPS,
    };
    const secReason = `Security level 2 TZ1 is incomplete ${tc.expectedMissing}.`;
    assert.equal(
      settingDormancy(`sec2tz1${tc.querySuffix}`, secCtx)?.reason,
      secReason,
      `Security ${tc.name}`,
    );
    const secNotes = collectSettingDormancyNotes(secCtx);
    assert.equal(secNotes.length, 1, `Security note ${tc.name}`);
    assert.equal(secNotes[0]?.message, secReason, `Security note ${tc.name}`);

    const hoCtx: SettingDormancyContext = {
      systemFamily: 'series30',
      settings: {
        holdOpen1Begin: tc.begin,
        holdOpen1End: tc.end,
        holdOpen1Days: '1111111',
        holdOpenRelay1: '10000000',
      },
      capabilities: ALL_CAPS,
    };
    const hoReason = `Hold Open row 1 is incomplete ${tc.expectedMissing}.`;
    assert.equal(
      settingDormancy(`holdOpen1${tc.querySuffix}`, hoCtx)?.reason,
      hoReason,
      `Hold Open ${tc.name}`,
    );
    const hoNotes = collectSettingDormancyNotes(hoCtx);
    assert.equal(hoNotes.length, 1, `Hold Open note ${tc.name}`);
    assert.equal(hoNotes[0]?.message, hoReason, `Hold Open note ${tc.name}`);
  }
});
