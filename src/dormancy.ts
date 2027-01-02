/**
 * @module dormancy
 *
 * Pure, browser-safe single source of truth for board setting dormancy ("stored, not in use")
 * across Series 30, Series 4E, and Series 1812 gates.
 *
 * Precedence: field-level capability -> parent switch -> per-relay availability (Relay 0 before Tracker).
 * Invariants:
 * - Secret keys (`masterCode`, `password`, `dslPassword`) are never inspected or emitted.
 * - `SettingDormancy.storedValue` is permitted ONLY for `relay1Time` and `relay2Time`.
 * - Entry-code range values (`relay*EntryCodeRangeFrom/To`) are never embedded in reasons or notes.
 * - A parent key never marks itself `PARENT_DISABLED`.
 */

import type { GateCapabilities, SystemFamily } from './contracts.ts';

/** Domain surface where a stored value is currently dormant ("stored, not in use"). */
export type DormantScope =
  | 'setting'
  | 'resident'
  | 'gateConfig'
  | 'tracker'
  | 'portal'
  | 'email'
  | 'domain'
  | 'login'
  | 'camera'
  | 'schedule'
  | 'bridge';

/** Stable machine-readable reason why a stored value is dormant. */
export type DormantReasonCode =
  | 'PARENT_DISABLED'
  | 'MODE_INACTIVE'
  | 'CAPABILITY_UNSUPPORTED'
  | 'TRACKER_OFF'
  | 'TRACKER_LOCKED'
  | 'RELAY_NOT_OPENABLE'
  | 'PORTAL_CAPABILITY_OFF'
  | 'RAW_UNRECOGNIZED'
  | 'SLOT_INAPPLICABLE';

/** Per-field dormancy annotation attached to `GateSettingRow.dormant` when a stored value is inactive. */
export interface SettingDormancy {
  /** Machine-readable reason code for client grouping/icons. */
  code: DormantReasonCode;
  /** Whether the entire field value is dormant ('whole') or only a subset of unavailable relays ('partial'). */
  extent: 'whole' | 'partial';
  /** Parent setting/capability/pref key governing activation (e.g. 'facilityEnabled', 'apbMode', 'supportsApb'). */
  controlledBy: string;
  /** Concise operator-facing explanation. Never contains secret or entry-code range values. */
  reason: string;
  /** Underlying intended value; allowed ONLY for `relay1Time` and `relay2Time`. Never set for secrets or entry-code ranges. */
  storedValue?: string;
  /** When `extent === 'partial'` (or unavailable-relay `'whole'`), 0-based dormant relay indices stored in the field. */
  dormantRelays?: number[];
}

/** Aggregated Rule 5 visibility note returned in `notes[]` on Settings, Send Preview, Prefs, Email, and History replies. */
export interface DormantNote {
  scope: DormantScope;
  code: DormantReasonCode;
  /** Setting key, group id, or pref key (e.g. 'facilityCodes', 'apb', 'tracker', 'smtp', 'antiPassBack'). */
  key: string;
  /** Short human label (e.g. "Facility Codes", "Tracker 2", "Custom SMTP"). */
  label: string;
  /** Human-readable explanation suitable for direct rendering. Never contains secrets or entry-code ranges. */
  message: string;
  /** Optional list of affected child keys or relay indices for detail expansion. */
  keys?: string[];
}

/** Pure input context for evaluating board setting dormancy. */
export interface SettingDormancyContext {
  systemFamily: SystemFamily;
  /** Intended non-secret setting values (key -> current string value). Secrets MUST NEVER be passed in. */
  settings: Readonly<Record<string, string>>;
  capabilities: GateCapabilities;
  prefs?: {
    tracker?: { enabled?: boolean; tracker1?: boolean; tracker2?: boolean } | null;
    gateConfig?: { antiPassBack?: string; areaCodes?: string } | null;
  } | null;
  /** Optional portal capability context (DK Cloud B-4; omitted = no website context, as in GET /settings). */
  portalAntiPassBackEnabled?: boolean;
}

const SECRET_KEYS: ReadonlySet<string> = new Set(['masterCode', 'password', 'dslPassword']);

const RELAY0_ONLY_KEYS: ReadonlySet<string> = new Set([
  'relay0Time',
  'relay0ToneMomentary',
  'relay0ToneHold',
  'relay0ToneRelease',
  'relay0ToneHold1Hr',
  'relay0EntryCodeRangeFrom',
  'relay0EntryCodeRangeTo',
]);

const APB_KEYS: ReadonlySet<string> = new Set([
  'apbMode',
  'apbRelaysIn',
  'apbRelaysOut',
  'apbCounterEvery',
  'apbCounterReset',
  'apbResyncAll',
  'apbResyncList',
  'apbScheduleEnabled',
  'apbScheduleDays',
  'apbScheduleTime',
]);

const EMAIL_1812_KEYS: ReadonlySet<string> = new Set([
  'emailName',
  'emailOtherInfo',
  'emailAddress',
  'emailSmtp',
  'emailDns1',
  'emailSmtpPort',
  'emailGmtOffset',
  'emailAuthEnabled',
  'dslUserId',
]);

const CALL_FORWARD_ALL_KEYS: ReadonlySet<string> = new Set([
  'callForwardName',
  'callForwardNumber',
  'callForwardTime',
  'callForwardDays',
  'callForwardHoliday',
]);

const CALL_FORWARD_SCHEDULE_KEYS: ReadonlySet<string> = new Set([
  'callForwardTime',
  'callForwardDays',
  'callForwardHoliday',
]);

const DND_CHILD_KEYS: ReadonlySet<string> = new Set(['dndTime', 'dndDays', 'dndHoliday']);

const FACILITY_CODE_RE = /^facilityCode([1-9]|10)$/;
const HOLIDAY_S30_RE = /^holiday([1-9]|[12]\d|3[0-2])$/;
const HOLD_OPEN_ROW_RE = /^holdOpen([1-7]|Hol)(Begin|End|Days)$/;
const HOLD_OPEN_RELAY_RE = /^holdOpenRelay([0-9]|1[0-8])$/;
const ELEVATOR_REF_RE = /^elevator([1-8])(Time|Elevators)$/;
const RELAY_ELEVATORS_RE = /^relay([0-9]|1[0-8])Elevators$/;
const SECURITY_ROW_RE = /^sec([2-9]|[12]\d|30)tz([1-4])(Begin|End|Days|Relays|Floors)$/;
const TZ_1812_CHILD_RE = /^timeZone([1-4])(Time|Days|Holiday|Relays)$/;
const HOLD_OPEN_1812_CHILD_RE = /^holdOpen([1-4])(Time|Days|Holiday|Relays)$/;
const NOTIFY_TX_1812_RE = /^notifyTx([0-2][0-9a-f]|3[0-4])$/i;
const DEV_NOTIFY_1812_RE = /^devNotify([1-9]|1\d|20)$/;

const RAW_ZERO_APB = '? (0x0)';
const RAW_ZERO_HOLIDAY = '? (0000)';

const isAllZeros = (value: string): boolean => /^0+$/.test(value);
const isEmptyMask = (value: string): boolean => value === '' || isAllZeros(value);
const isEmptyBool = (value: string): boolean => value === '' || value === 'No';
const isTracker1Active = (ctx: SettingDormancyContext): boolean =>
  ctx.capabilities.supportsTracker &&
  ctx.prefs?.tracker?.enabled === true &&
  ctx.prefs?.tracker?.tracker1 === true;
const isTracker2Active = (ctx: SettingDormancyContext): boolean =>
  ctx.capabilities.supportsTracker &&
  ctx.prefs?.tracker?.enabled === true &&
  ctx.prefs?.tracker?.tracker2 === true;

/** Whether a 0-based Series 30/4E relay (0..18) is currently available on the gate. */
function isRelayAvailable(relay: number, ctx: SettingDormancyContext): boolean {
  if (relay === 0) return ctx.capabilities.supportsRelay0;
  if (relay === 1 || relay === 2) return true;
  if (relay >= 3 && relay <= 10) return isTracker2Active(ctx);
  if (relay >= 11 && relay <= 18) return isTracker1Active(ctx);
  return false;
}

function formatRelayList(relays: readonly number[]): string {
  return relays.length === 1 ? `Relay ${relays[0]}` : `Relays ${relays.join(', ')}`;
}

/** Builds the Tracker control key and accurate reason sentence for unavailable Tracker relays (`3..18`). */
function describeUnavailableTrackerRelays(
  trackerRelays: readonly number[],
  ctx: SettingDormancyContext,
): { controlledBy: string; reason: string } {
  const relayText = formatRelayList(trackerRelays);
  const single = trackerRelays.length === 1;
  const hasT2 = trackerRelays.some((r) => r >= 3 && r <= 10);
  const hasT1 = trackerRelays.some((r) => r >= 11 && r <= 18);

  if (!ctx.capabilities.supportsTracker) {
    return {
      controlledBy: 'supportsTracker',
      reason: `${relayText} ${single ? 'requires' : 'require'} Tracker expansion, which is not supported on this gate.`,
    };
  }
  if (ctx.prefs?.tracker?.enabled !== true) {
    return {
      controlledBy: 'tracker.enabled',
      reason: `${relayText} ${single ? 'is' : 'are'} inactive while Tracker expansion is off.`,
    };
  }
  if (hasT1 && hasT2) {
    return {
      controlledBy: 'tracker',
      reason: `${relayText} are inactive while Tracker 1 and Tracker 2 are off.`,
    };
  }
  if (hasT2) {
    return {
      controlledBy: 'tracker.tracker2',
      reason: `${relayText} ${single ? 'is' : 'are'} inactive while Tracker 2 (relays 3–10) is off.`,
    };
  }
  return {
    controlledBy: 'tracker.tracker1',
    reason: `${relayText} ${single ? 'is' : 'are'} inactive while Tracker 1 (relays 11–18) is off.`,
  };
}

/** Decodes comma-separated 0..18 relay numbers (used by `apbRelaysIn` / `apbRelaysOut`). */
function decodeCsvRelays(value: string): number[] {
  if (!value || value.startsWith('? (')) return [];
  const seen = new Set<number>();
  for (const part of value.split(',')) {
    const trimmed = part.trim();
    if (!/^\d{1,2}$/.test(trimmed)) continue;
    const relay = Number(trimmed);
    if (relay >= 0 && relay <= 18) seen.add(relay);
  }
  return [...seen].sort((a, b) => a - b);
}

/** Decodes a position bitmask (`'0'`/`'1'` string) into ascending 0-based relay indices. */
function decodePositionMaskRelays(value: string, maxLen: number): number[] {
  if (value.length === 0 || value.length > maxLen || !/^[01]+$/.test(value)) return [];
  const relays: number[] = [];
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '1') relays.push(i);
  }
  return relays;
}

/**
 * Evaluates a selected-relay field (or single relay) by splitting selected relays into available vs
 * unavailable subsets. Precedence for mixed unavailable relays: capability (`supportsRelay0`) -> Tracker.
 */
function evaluateSelectedRelays(
  selectedRelays: readonly number[],
  ctx: SettingDormancyContext,
): SettingDormancy | null {
  if (selectedRelays.length === 0) return null;
  const unavailable = selectedRelays.filter((relay) => !isRelayAvailable(relay, ctx));
  if (unavailable.length === 0) return null;

  const extent: 'whole' | 'partial' =
    unavailable.length === selectedRelays.length ? 'whole' : 'partial';
  const hasRelay0 = unavailable.includes(0);

  if (hasRelay0) {
    const trackerRelays = unavailable.filter((r) => r >= 3);
    const reason =
      trackerRelays.length > 0
        ? `Relay 0 is not supported on this gate; ${describeUnavailableTrackerRelays(trackerRelays, ctx).reason}`
        : 'Relay 0 is not supported on this gate.';
    return {
      code: 'CAPABILITY_UNSUPPORTED',
      extent,
      controlledBy: 'supportsRelay0',
      dormantRelays: unavailable,
      reason,
    };
  }

  const { controlledBy, reason } = describeUnavailableTrackerRelays(unavailable, ctx);
  return {
    code: 'TRACKER_OFF',
    extent,
    controlledBy,
    dormantRelays: unavailable,
    reason,
  };
}

/** True when any available relay (0..18) has Hold Open row `rowIndex` (0..6 = rows 1–7, 7 = Hol) set. */
function hasAvailableHoldOpenRelay(rowIndex: number, ctx: SettingDormancyContext): boolean {
  for (let relay = 0; relay <= 18; relay++) {
    if (!isRelayAvailable(relay, ctx)) continue;
    const mask = ctx.settings[`holdOpenRelay${relay}`];
    if (typeof mask === 'string' && mask.length === 8 && /^[01]{8}$/.test(mask)) {
      if (mask[rowIndex] === '1') return true;
    }
  }
  return false;
}

/**
 * Hold Open holidays in use: `holdOpenHolBegin` or `holdOpenHolEnd` is set AND an available relay
 * has row index 7 set. Blank `holdOpenHolDays` does not make holidays dormant.
 */
function isHoldOpenHolidayInUse(ctx: SettingDormancyContext): boolean {
  const hasTime = Boolean(ctx.settings.holdOpenHolBegin || ctx.settings.holdOpenHolEnd);
  return hasTime && hasAvailableHoldOpenRelay(7, ctx);
}

function isNonEmptyApbValue(key: string, value: string): boolean {
  if (value === '') return false;
  if (key === 'apbMode' || key === 'apbCounterEvery') return value !== 'Off';
  if (key === 'apbResyncAll' || key === 'apbScheduleEnabled') return value !== 'No';
  if (key === 'apbScheduleDays') return !isAllZeros(value);
  return true;
}

function evaluateApbSetting(
  key: string,
  value: string,
  ctx: SettingDormancyContext,
): SettingDormancy | null {
  if (!isNonEmptyApbValue(key, value)) return null;

  if (!ctx.capabilities.supportsApb) {
    return {
      code: 'CAPABILITY_UNSUPPORTED',
      extent: 'whole',
      controlledBy: 'supportsApb',
      reason: 'Anti-Pass Back is not supported on this gate.',
    };
  }
  if (ctx.portalAntiPassBackEnabled === false) {
    return {
      code: 'PORTAL_CAPABILITY_OFF',
      extent: 'whole',
      controlledBy: 'portalAntiPassBackEnabled',
      reason: 'Anti-Pass Back is disabled for this system in DK Cloud.',
    };
  }
  if (key === 'apbMode') {
    if (value === RAW_ZERO_APB) {
      return {
        code: 'RAW_UNRECOGNIZED',
        extent: 'whole',
        controlledBy: 'apbMode',
        reason: 'Anti-Pass Back mode holds raw zero byte (? (0x0)) and is treated as Off.',
      };
    }
    return null;
  }

  const apbMode = ctx.settings.apbMode;
  if (apbMode === 'Off' || apbMode === RAW_ZERO_APB) {
    return {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: 'apbMode',
      reason: 'Anti-Pass Back is off.',
    };
  }

  if (key === 'apbCounterReset') {
    if (ctx.settings.apbCounterEvery === 'Off') {
      return {
        code: 'PARENT_DISABLED',
        extent: 'whole',
        controlledBy: 'apbCounterEvery',
        reason: 'Record Facility Counter Every is off.',
      };
    }
    return null;
  }

  if (key === 'apbScheduleDays' || key === 'apbScheduleTime') {
    if (ctx.settings.apbScheduleEnabled !== 'Yes') {
      return {
        code: 'PARENT_DISABLED',
        extent: 'whole',
        controlledBy: 'apbScheduleEnabled',
        reason: 'Scheduled Re-Sync All is off.',
      };
    }
    return null;
  }

  if (key === 'apbRelaysIn' || key === 'apbRelaysOut') {
    return evaluateSelectedRelays(decodeCsvRelays(value), ctx);
  }

  return null;
}

function missingScheduleParts(hasBegin: boolean, hasEnd: boolean, hasDays: boolean): string[] {
  const missing: string[] = [];
  if (!hasBegin && !hasEnd) missing.push('begin and end times');
  else if (!hasBegin) missing.push('begin time');
  else if (!hasEnd) missing.push('end time');
  if (!hasDays) missing.push('days');
  return missing;
}

function evaluateHoldOpenRow(
  label: string,
  field: string,
  value: string,
  ctx: SettingDormancyContext,
): SettingDormancy | null {
  if (field === 'Days' ? isEmptyMask(value) : value === '') return null;
  const rowIndex = label === 'Hol' ? 7 : Number(label) - 1;
  const hasBegin = Boolean(ctx.settings[`holdOpen${label}Begin`]);
  const hasEnd = Boolean(ctx.settings[`holdOpen${label}End`]);
  const hasDays = !isEmptyMask(ctx.settings[`holdOpen${label}Days`] ?? '');
  const hasRelay = hasAvailableHoldOpenRelay(rowIndex, ctx);
  const missing = missingScheduleParts(hasBegin, hasEnd, hasDays);
  if (!hasRelay) missing.push('an active relay');
  if (missing.length === 0) return null;

  return {
    code: 'SLOT_INAPPLICABLE',
    extent: 'whole',
    controlledBy: `holdOpen${label}`,
    reason: `Hold Open row ${label} is incomplete (missing ${missing.join(', ')}).`,
  };
}

function evaluateSecurityRow(
  level: string,
  tz: string,
  field: string,
  value: string,
  ctx: SettingDormancyContext,
): SettingDormancy | null {
  const empty = field === 'Days' || field === 'Relays' ? isEmptyMask(value) : value === '';
  if (empty) return null;

  if (!ctx.capabilities.supportsSecurityLevels) {
    return {
      code: 'CAPABILITY_UNSUPPORTED',
      extent: 'whole',
      controlledBy: 'supportsSecurityLevels',
      reason: 'Security levels are not supported on this gate.',
    };
  }

  const prefix = `sec${level}tz${tz}`;
  const hasBegin = Boolean(ctx.settings[`${prefix}Begin`]);
  const hasEnd = Boolean(ctx.settings[`${prefix}End`]);
  const hasDays = !isEmptyMask(ctx.settings[`${prefix}Days`] ?? '');
  const missing = missingScheduleParts(hasBegin, hasEnd, hasDays);
  if (missing.length > 0) {
    return {
      code: 'SLOT_INAPPLICABLE',
      extent: 'whole',
      controlledBy: prefix,
      reason: `Security level ${level} TZ${tz} is incomplete (missing ${missing.join(', ')}).`,
    };
  }

  const relaysValue = ctx.settings[`${prefix}Relays`] ?? '';
  const selectedRelays = decodePositionMaskRelays(relaysValue, 19);
  if (field === 'Relays') {
    return evaluateSelectedRelays(selectedRelays, ctx);
  }

  const hasAvailableRelays = selectedRelays.some((relay) => isRelayAvailable(relay, ctx));
  const floorsValue = ctx.settings[`${prefix}Floors`] ?? '';
  const hasFloors = floorsValue.trim() !== '';
  if (!hasAvailableRelays && !hasFloors) {
    return {
      code: 'SLOT_INAPPLICABLE',
      extent: 'whole',
      controlledBy: prefix,
      reason: `Security level ${level} TZ${tz} has no active relays or floors selected.`,
    };
  }
  return null;
}

function evaluateTrackerLockedStrikeTime(
  relay: 1 | 2,
  value: string,
  ctx: SettingDormancyContext,
): SettingDormancy | null {
  const locked = relay === 1 ? isTracker1Active(ctx) : isTracker2Active(ctx);
  if (!locked) return null;
  const hasStored = value !== '' && value !== '0';
  return {
    code: 'TRACKER_LOCKED',
    extent: 'whole',
    controlledBy: relay === 1 ? 'tracker.tracker1' : 'tracker.tracker2',
    reason: hasStored
      ? `Tracker ${relay} locks Relay ${relay} strike time to 0s; the saved value is restored when Tracker ${relay} is turned off.`
      : `Tracker ${relay} locks Relay ${relay} strike time to 0s.`,
    ...(hasStored ? { storedValue: value } : {}),
  };
}

function evaluateSeries30Or4e(key: string, ctx: SettingDormancyContext): SettingDormancy | null {
  const value = ctx.settings[key] ?? '';

  if (key === 'relay1Time') return evaluateTrackerLockedStrikeTime(1, value, ctx);
  if (key === 'relay2Time') return evaluateTrackerLockedStrikeTime(2, value, ctx);

  if (key === 'outsideLineDigit') {
    if (value === '' || ctx.capabilities.supportsOutsideLineDigit) return null;
    return {
      code: 'CAPABILITY_UNSUPPORTED',
      extent: 'whole',
      controlledBy: 'supportsOutsideLineDigit',
      reason: 'Outside line digit is not supported on this gate.',
    };
  }

  if (RELAY0_ONLY_KEYS.has(key)) {
    const empty = key === 'relay0Time' ? value === '' || value === '0' : value === '';
    if (empty || ctx.capabilities.supportsRelay0) return null;
    return {
      code: 'CAPABILITY_UNSUPPORTED',
      extent: 'whole',
      controlledBy: 'supportsRelay0',
      dormantRelays: [0],
      reason: 'Relay 0 is not supported on this gate.',
    };
  }

  if (key === 'relayPostalSwitch' || key === 'relayRotaryDial9') {
    return evaluateSelectedRelays(decodePositionMaskRelays(value, 8), ctx);
  }

  if (key === 'holidaysForSecurity') {
    if (isEmptyBool(value) || ctx.capabilities.supportsSecurityLevels) return null;
    return {
      code: 'CAPABILITY_UNSUPPORTED',
      extent: 'whole',
      controlledBy: 'supportsSecurityLevels',
      reason: 'Security levels are not supported on this gate.',
    };
  }

  if (APB_KEYS.has(key)) return evaluateApbSetting(key, value, ctx);

  if (FACILITY_CODE_RE.test(key)) {
    if (value === '' || ctx.settings.facilityEnabled === 'Yes') return null;
    return {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: 'facilityEnabled',
      reason: 'Facility codes are disabled.',
    };
  }

  if (HOLIDAY_S30_RE.test(key)) {
    if (value === '') return null;
    if (value === RAW_ZERO_HOLIDAY) {
      return {
        code: 'RAW_UNRECOGNIZED',
        extent: 'whole',
        controlledBy: key,
        reason: 'Holiday slot holds raw zero bytes (? (0000)) and is ignored by the gate.',
      };
    }
    const secHolidaysOn =
      ctx.capabilities.supportsSecurityLevels && ctx.settings.holidaysForSecurity === 'Yes';
    if (secHolidaysOn || isHoldOpenHolidayInUse(ctx)) return null;
    return {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: 'holidaysForSecurity',
      reason: 'Neither Holidays for Security Levels nor Hold Open holiday row is active.',
    };
  }

  const holdOpenRelayMatch = HOLD_OPEN_RELAY_RE.exec(key);
  if (holdOpenRelayMatch) {
    if (isEmptyMask(value)) return null;
    return evaluateSelectedRelays([Number(holdOpenRelayMatch[1])], ctx);
  }

  const holdOpenRowMatch = HOLD_OPEN_ROW_RE.exec(key);
  if (holdOpenRowMatch?.[1] && holdOpenRowMatch[2]) {
    return evaluateHoldOpenRow(holdOpenRowMatch[1], holdOpenRowMatch[2], value, ctx);
  }

  const elevatorRefMatch = ELEVATOR_REF_RE.exec(key);
  if (elevatorRefMatch?.[2]) {
    const empty = elevatorRefMatch[2] === 'Elevators' ? isEmptyMask(value) : value === '';
    if (empty || ctx.capabilities.supportsElevators) return null;
    return {
      code: 'CAPABILITY_UNSUPPORTED',
      extent: 'whole',
      controlledBy: 'supportsElevators',
      reason: 'Elevator control is not supported on this gate.',
    };
  }

  const relayElevMatch = RELAY_ELEVATORS_RE.exec(key);
  if (relayElevMatch) {
    if (isEmptyMask(value)) return null;
    const relay = Number(relayElevMatch[1]);
    if (relay === 0 && !ctx.capabilities.supportsRelay0) {
      return evaluateSelectedRelays([0], ctx);
    }
    if (!ctx.capabilities.supportsElevators) {
      return {
        code: 'CAPABILITY_UNSUPPORTED',
        extent: 'whole',
        controlledBy: 'supportsElevators',
        reason: 'Elevator control is not supported on this gate.',
      };
    }
    return relay >= 3 ? evaluateSelectedRelays([relay], ctx) : null;
  }

  const secMatch = SECURITY_ROW_RE.exec(key);
  if (secMatch?.[1] && secMatch[2] && secMatch[3]) {
    return evaluateSecurityRow(secMatch[1], secMatch[2], secMatch[3], value, ctx);
  }

  return null;
}

function isEmpty1812ScheduleField(field: string, value: string): boolean {
  if (field === 'Days') return value === '' || value === '-------' || isAllZeros(value);
  if (field === 'Holiday') return isEmptyBool(value);
  return value === '';
}

function isEmpty1812EmailChild(key: string, value: string): boolean | null {
  if (EMAIL_1812_KEYS.has(key)) {
    if (value === '') return true;
    if (key === 'emailDns1') return value === '0.0.0.0';
    if (key === 'emailSmtpPort' || key === 'emailGmtOffset') return value === '0';
    if (key === 'emailAuthEnabled') return value === 'No';
    return false;
  }
  if (NOTIFY_TX_1812_RE.test(key)) return isEmptyBool(value);
  if (DEV_NOTIFY_1812_RE.test(key)) return value === '';
  return null;
}

function evaluateSeries1812(key: string, ctx: SettingDormancyContext): SettingDormancy | null {
  const value = ctx.settings[key] ?? '';

  const tzMatch = TZ_1812_CHILD_RE.exec(key);
  if (tzMatch?.[1] && tzMatch[2]) {
    if (isEmpty1812ScheduleField(tzMatch[2], value)) return null;
    const parent = `timeZone${tzMatch[1]}Active`;
    if (ctx.settings[parent] === 'Yes') return null;
    return {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: parent,
      reason: `Time Zone ${tzMatch[1]} is inactive.`,
    };
  }

  const hoMatch = HOLD_OPEN_1812_CHILD_RE.exec(key);
  if (hoMatch?.[1] && hoMatch[2]) {
    if (isEmpty1812ScheduleField(hoMatch[2], value)) return null;
    const parent = `holdOpen${hoMatch[1]}Active`;
    if (ctx.settings[parent] === 'Yes') return null;
    return {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: parent,
      reason: `Hold Open ${hoMatch[1]} is inactive.`,
    };
  }

  if (CALL_FORWARD_ALL_KEYS.has(key)) {
    const suffix = key.slice('callForward'.length);
    if (isEmpty1812ScheduleField(suffix, value)) return null;
    const mode = ctx.settings.callForwardMode;
    if (mode === '0') {
      return {
        code: 'PARENT_DISABLED',
        extent: 'whole',
        controlledBy: 'callForwardMode',
        reason: 'Call forward is off.',
      };
    }
    if (mode === '1' && CALL_FORWARD_SCHEDULE_KEYS.has(key)) {
      return {
        code: 'PARENT_DISABLED',
        extent: 'whole',
        controlledBy: 'callForwardMode',
        reason: 'Call forward is set to Always, so schedule settings are not used.',
      };
    }
    return null;
  }

  if (DND_CHILD_KEYS.has(key)) {
    const suffix = key.slice('dnd'.length);
    if (isEmpty1812ScheduleField(suffix, value)) return null;
    if (ctx.settings.dndEnabled === 'Yes') return null;
    return {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: 'dndEnabled',
      reason: 'Do Not Disturb is off.',
    };
  }

  const emailChildEmpty = isEmpty1812EmailChild(key, value);
  if (emailChildEmpty !== null) {
    if (emailChildEmpty) return null;
    if (ctx.settings.emailDisabled === '1') {
      return {
        code: 'PARENT_DISABLED',
        extent: 'whole',
        controlledBy: 'emailDisabled',
        reason: 'Board email is disabled.',
      };
    }
    if (key === 'dslUserId' && ctx.settings.emailAuthEnabled !== 'Yes') {
      return {
        code: 'PARENT_DISABLED',
        extent: 'whole',
        controlledBy: 'emailAuthEnabled',
        reason: 'SMTP authentication is disabled.',
      };
    }
    return null;
  }

  return null;
}

/**
 * Pure single source of truth returning dormancy metadata for a board setting key, or `null` when active.
 * Secret keys always return `null`. `storedValue` is populated ONLY for `relay1Time` and `relay2Time`.
 */
export function settingDormancy(key: string, ctx: SettingDormancyContext): SettingDormancy | null {
  if (SECRET_KEYS.has(key)) return null;
  if (ctx.systemFamily === 'series1812') return evaluateSeries1812(key, ctx);
  return evaluateSeries30Or4e(key, ctx);
}

interface NoteGroupMeta {
  groupKey: string;
  label: string;
}

function noteGroupFor(
  key: string,
  dormant: SettingDormancy,
  ctx: SettingDormancyContext,
): NoteGroupMeta {
  if (ctx.systemFamily === 'series1812') {
    const tzMatch = TZ_1812_CHILD_RE.exec(key);
    if (tzMatch?.[1])
      return { groupKey: `timeZone${tzMatch[1]}`, label: `Time Zone ${tzMatch[1]}` };
    const hoMatch = HOLD_OPEN_1812_CHILD_RE.exec(key);
    if (hoMatch?.[1])
      return { groupKey: `holdOpen${hoMatch[1]}`, label: `Hold Open ${hoMatch[1]}` };
    if (CALL_FORWARD_ALL_KEYS.has(key)) {
      return ctx.settings.callForwardMode === '1'
        ? { groupKey: 'callForwardSchedule', label: 'Call Forward Schedule' }
        : { groupKey: 'callForward', label: 'Call Forward' };
    }
    if (DND_CHILD_KEYS.has(key)) return { groupKey: 'dnd', label: 'Do Not Disturb' };
    if (dormant.controlledBy === 'emailAuthEnabled') {
      return { groupKey: 'emailAuth', label: 'SMTP Authentication' };
    }
    return { groupKey: 'boardEmail', label: 'Board Email' };
  }

  if (key === 'relay1Time') return { groupKey: 'relay1Time', label: 'Relay 1 Strike Time' };
  if (key === 'relay2Time') return { groupKey: 'relay2Time', label: 'Relay 2 Strike Time' };
  if (key === 'outsideLineDigit') {
    return { groupKey: 'outsideLineDigit', label: 'Outside Line Digit' };
  }
  if (key === 'relayPostalSwitch') {
    return { groupKey: 'relayPostalSwitch', label: 'Postal Switch Relays' };
  }
  if (key === 'relayRotaryDial9') {
    return { groupKey: 'relayRotaryDial9', label: 'Rotary Dial 9 Relays' };
  }
  if (
    dormant.controlledBy === 'supportsRelay0' &&
    (RELAY0_ONLY_KEYS.has(key) || key === 'holdOpenRelay0' || key === 'relay0Elevators')
  ) {
    return { groupKey: 'relay0', label: 'Relay 0' };
  }
  if (FACILITY_CODE_RE.test(key)) return { groupKey: 'facilityCodes', label: 'Facility Codes' };
  if (HOLIDAY_S30_RE.test(key)) {
    return dormant.code === 'RAW_UNRECOGNIZED'
      ? { groupKey: 'holidaysRaw', label: 'Holidays' }
      : { groupKey: 'holidays', label: 'Holidays' };
  }
  if (APB_KEYS.has(key)) {
    if (key === 'apbMode' && dormant.code === 'RAW_UNRECOGNIZED') {
      return { groupKey: 'apbMode', label: 'Anti-Pass Back Mode' };
    }
    if (dormant.controlledBy === 'apbCounterEvery') {
      return { groupKey: 'apbCounterReset', label: 'APB Facility Counter' };
    }
    if (dormant.controlledBy === 'apbScheduleEnabled') {
      return { groupKey: 'apbSchedule', label: 'APB Scheduled Re-Sync' };
    }
    if ((key === 'apbRelaysIn' || key === 'apbRelaysOut') && dormant.dormantRelays) {
      return { groupKey: 'apbRelays', label: 'Anti-Pass Back Relays' };
    }
    return { groupKey: 'apb', label: 'Anti-Pass Back' };
  }
  if (key === 'holidaysForSecurity' || SECURITY_ROW_RE.test(key)) {
    if (
      dormant.code === 'CAPABILITY_UNSUPPORTED' &&
      dormant.controlledBy === 'supportsSecurityLevels'
    ) {
      return { groupKey: 'security', label: 'Security Levels' };
    }
    if (dormant.code === 'SLOT_INAPPLICABLE') {
      return { groupKey: 'securitySchedules', label: 'Security Schedules' };
    }
    return { groupKey: 'securityRelays', label: 'Security Relays' };
  }
  const holdOpenRelayMatch = HOLD_OPEN_RELAY_RE.exec(key);
  if (holdOpenRelayMatch) {
    return Number(holdOpenRelayMatch[1]) <= 10
      ? { groupKey: 'holdOpenTracker2', label: 'Hold Open (Tracker 2)' }
      : { groupKey: 'holdOpenTracker1', label: 'Hold Open (Tracker 1)' };
  }
  if (HOLD_OPEN_ROW_RE.test(key)) {
    return { groupKey: 'holdOpenSchedules', label: 'Hold Open Schedules' };
  }
  const relayElevMatch = RELAY_ELEVATORS_RE.exec(key);
  if (ELEVATOR_REF_RE.test(key) || relayElevMatch) {
    if (dormant.code === 'CAPABILITY_UNSUPPORTED') {
      return { groupKey: 'elevators', label: 'Elevators' };
    }
    return Number(relayElevMatch?.[1] ?? 0) <= 10
      ? { groupKey: 'elevatorTracker2', label: 'Relay Elevators (Tracker 2)' }
      : { groupKey: 'elevatorTracker1', label: 'Relay Elevators (Tracker 1)' };
  }

  return { groupKey: key, label: key };
}

interface NoteBucket {
  groupKey: string;
  label: string;
  code: DormantReasonCode;
  keys: string[];
  relays: Set<number>;
  rows: Set<string>;
  sampleReason: string;
  storedValue?: string;
}

function buildBucketMessage(bucket: NoteBucket): string {
  if (
    (bucket.groupKey === 'relay1Time' || bucket.groupKey === 'relay2Time') &&
    bucket.storedValue !== undefined
  ) {
    const relay = bucket.groupKey === 'relay1Time' ? 1 : 2;
    return `Relay ${relay} strike time (${bucket.storedValue}s) is stored, not in use while Tracker ${relay} locks it to 0s.`;
  }
  const count = bucket.keys.length;
  if (bucket.groupKey === 'securitySchedules' || bucket.groupKey === 'holdOpenSchedules') {
    if (bucket.rows.size > 1) {
      const kind = bucket.groupKey === 'securitySchedules' ? 'Security' : 'Hold Open';
      return `${count} ${kind} schedule settings are in ${bucket.rows.size} incomplete rows (stored, not in use).`;
    }
    return bucket.sampleReason;
  }
  if (count === 1) return bucket.sampleReason;
  if (bucket.relays.size > 0) {
    const sorted = [...bucket.relays].sort((a, b) => a - b);
    return `${count} settings reference inactive ${formatRelayList(sorted).toLowerCase()} (stored, not in use).`;
  }
  return `${count} ${bucket.label.toLowerCase()} settings are stored, not in use: ${bucket.sampleReason}`;
}

/**
 * Aggregates concise, deduplicated `DormantNote[]` for all dormant non-empty stored settings in `ctx`.
 * Never includes secret values or entry-code range values.
 */
export function collectSettingDormancyNotes(
  ctx: SettingDormancyContext,
  options?: { keys?: readonly string[] },
): DormantNote[] {
  const candidateKeys = options?.keys ? [...new Set(options.keys)] : Object.keys(ctx.settings);
  const buckets = new Map<string, NoteBucket>();

  for (const key of candidateKeys) {
    const dormant = settingDormancy(key, ctx);
    if (!dormant) continue;
    if (dormant.code === 'TRACKER_LOCKED' && dormant.storedValue === undefined) continue;

    const meta = noteGroupFor(key, dormant, ctx);
    const bucketId = `${meta.groupKey}:${dormant.code}`;
    let bucket = buckets.get(bucketId);
    if (!bucket) {
      bucket = {
        groupKey: meta.groupKey,
        label: meta.label,
        code: dormant.code,
        keys: [],
        relays: new Set<number>(),
        rows: new Set<string>(),
        sampleReason: dormant.reason,
        ...(dormant.storedValue !== undefined ? { storedValue: dormant.storedValue } : {}),
      };
      buckets.set(bucketId, bucket);
    }
    bucket.keys.push(key);
    bucket.rows.add(dormant.controlledBy);
    if (dormant.dormantRelays) {
      for (const relay of dormant.dormantRelays) bucket.relays.add(relay);
    }
  }

  const notes: DormantNote[] = [];
  for (const bucket of buckets.values()) {
    notes.push({
      scope: 'setting',
      code: bucket.code,
      key: bucket.groupKey,
      label: bucket.label,
      message: buildBucketMessage(bucket),
      keys: bucket.keys,
    });
  }
  return notes;
}
