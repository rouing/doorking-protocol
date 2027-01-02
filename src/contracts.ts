/**
 * @module contracts
 *
 * Canonical DoorKing API contract types and connection/family guards shared by `api/`, `web-ui/`, and `mcp/`.
 * Pure TypeScript / ECMAScript with zero Node or DOM runtime dependencies.
 */

/** How the gate is reached through DKS Cloud (DoorKing32's DKS communication types). */
export const SOAP_CONN_TYPES = [
  'dks_cellular',
  'dks_data_ip',
  'dks_voip',
  'im_server_modem',
] as const;
/** Direct links from the server (DoorKing32's "Network", "RS-232 Direct", and ESP32 Serial Bridge). */
export const DIRECT_CONN_TYPES = ['network_tcp', 'rs232', 'serial_bridge'] as const;
/** Client-bridged links (e.g. desktop browser Web Serial API): transfers run through `/local-sync/*` leases. */
export const CLIENT_CONN_TYPES = ['local_serial'] as const;
export const CONN_TYPES = [...SOAP_CONN_TYPES, ...DIRECT_CONN_TYPES, ...CLIENT_CONN_TYPES] as const;

export type ConnType = (typeof CONN_TYPES)[number];
export type SoapConnType = (typeof SOAP_CONN_TYPES)[number];
export type DirectConnType = (typeof DIRECT_CONN_TYPES)[number];
export type ClientConnType = (typeof CLIENT_CONN_TYPES)[number];

export const isDirectConnType = (connType: unknown): connType is DirectConnType =>
  (DIRECT_CONN_TYPES as readonly unknown[]).includes(connType);

export const isSoapConnType = (connType: unknown): connType is SoapConnType =>
  (SOAP_CONN_TYPES as readonly unknown[]).includes(connType);

export const isClientConnType = (connType: unknown): connType is ClientConnType =>
  (CLIENT_CONN_TYPES as readonly unknown[]).includes(connType);

export const SYSTEM_FAMILIES = ['series30', 'series4e', 'series1812'] as const;
export type SystemFamily = (typeof SYSTEM_FAMILIES)[number];

export const isSystemFamily = (value: unknown): value is SystemFamily =>
  (SYSTEM_FAMILIES as readonly unknown[]).includes(value);

/** Structured firmware/board notice produced server-side for clients (e.g. 1812 firmware revision rules). */
export interface BoardNotice {
  severity: 'info' | 'warning';
  code: string;
  message: string;
}

/** Handshake hardware metadata reported by DoorKing 1812 boards (persisted in `managed_gates.board_info`). */
export interface BoardInfo {
  boardId: number;
  fwRev: number;
  compatSuffix: string;
  notices?: BoardNotice[];
}

/** A gate's board model, as a gate admin enters it (Series 30: 1833-1838; Series 4E: 1803PC-1818; none on 1812). */
export type BoardModel =
  '1833' | '1834' | '1835' | '1837' | '1838' | '1803PC' | '1815' | '1817' | '1818';

/** A board revision letter ('Z' stands for "Z or higher"). */
export type BoardRevision =
  | 'A'
  | 'B'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'J'
  | 'K'
  | 'L'
  | 'M'
  | 'N'
  | 'O'
  | 'P'
  | 'Q'
  | 'R'
  | 'S'
  | 'T'
  | 'U'
  | 'V'
  | 'W'
  | 'X'
  | 'Y'
  | 'Z';

/** Whether a Series 4E board has MemPLUS ('Y' = On, 'N' = Off), the two values DoorKing32 sends. */
export type MemPlus = 'Y' | 'N';

/** A `names.bin` area-code mode: 10 or 255 area codes. */
export type AreaCodeMode = 10 | 255;

export const GATE_SETTING_KINDS = [
  'text',
  'number',
  'bool',
  'enum',
  'timeRange',
  'dayMask',
  'relayMask',
  'date',
  'device',
  'time',
  'monthDay',
  'bitMask',
  'floorMask',
] as const;

export type GateSettingKind = (typeof GATE_SETTING_KINDS)[number];

/** @deprecated Removed in v2.0.0 */
export const isGateSettingKind = (value: unknown): value is GateSettingKind =>
  (GATE_SETTING_KINDS as readonly unknown[]).includes(value);

export interface GateSettingOption {
  value: string;
  label: string;
}

export type LiveRelaysReason = 'connection' | 'family' | 'boardRevision';

/** What a gate's family, connection type, and board profile allow. Server-published single source of truth. */
export interface GateCapabilities {
  systemFamily: SystemFamily;
  liveRelays: boolean;
  fullImageSync: boolean;
  incrementalTransactions: boolean;
  serverInitiated: boolean;
  maxRelays: number;
  builtInRelays: number;
  maxDirectorySlots: number;
  imageSizeBytes: number;
  writesEnabled: boolean;
  supportsTracker: boolean;
  supportsElevators: boolean;
  supportsApb: boolean;
  supportsAreaCodes: boolean;
  supportsDirDigits: boolean;
  supportsHiddenDirectory: boolean;
  supportsFlashCodes: boolean;
  supportsCallForward: boolean;
  supportsDnd: boolean;
  supportsBoardEmail: boolean;
  supportsDeviceTypes: boolean;
  supportsResidentTimeZones: boolean;
  entryCodeDigits: number;
  allowedConnTypes: ConnType[];
  /** The "Area codes" settings the board can hold (empty on a family without area codes). */
  areaCodeModes: AreaCodeMode[];
  supportsOutsideLineDigit: boolean;
  supportsDownloadStamps: boolean;
  supportsMemPlus: boolean;
  supportsRelay0: boolean;
  supportsCards: boolean;
  supportsSecurityLevels: boolean;
  /** True only when the gate can use the DK Cloud overlay (Series 30 SOAP). */
  supportsDkCloud: boolean;
  /** True when Web Serial Send is allowed (`false` when `dkCloudEnabled === true`). */
  supportsLocalSerialSend: boolean;
  serialBauds: number[];
  /** The on-site relay test from the browser over Web Serial. */
  localRelays: boolean;
  /** True when live relays must be refreshed manually rather than auto-polled (e.g. Series 1812 over network_tcp). */
  manualRelayRefreshOnly: boolean;
  /**
   * Present only when `liveRelays` is false: 'family' when the family has live relays on no connection type,
   * 'connection' when another connection type of the family has them, 'boardRevision' when the board revision took them away.
   */
  liveRelaysReason?: LiveRelaysReason;
  /** Human-readable explanation when `liveRelays` is false. */
  liveRelaysMessage?: string | null;
}

/** Fail-closed capability baseline: all booleans false, numbers 0, and arrays empty. */
export const EMPTY_RESTRICTED_CAPABILITIES: Readonly<GateCapabilities> = Object.freeze({
  systemFamily: 'series30',
  liveRelays: false,
  fullImageSync: false,
  incrementalTransactions: false,
  serverInitiated: false,
  maxRelays: 0,
  builtInRelays: 0,
  maxDirectorySlots: 0,
  imageSizeBytes: 0,
  writesEnabled: false,
  supportsTracker: false,
  supportsElevators: false,
  supportsApb: false,
  supportsAreaCodes: false,
  supportsDirDigits: false,
  supportsHiddenDirectory: false,
  supportsFlashCodes: false,
  supportsCallForward: false,
  supportsDnd: false,
  supportsBoardEmail: false,
  supportsDeviceTypes: false,
  supportsResidentTimeZones: false,
  entryCodeDigits: 0,
  allowedConnTypes: Object.freeze([] as ConnType[]) as ConnType[],
  areaCodeModes: Object.freeze([] as AreaCodeMode[]) as AreaCodeMode[],
  supportsOutsideLineDigit: false,
  supportsDownloadStamps: false,
  supportsMemPlus: false,
  supportsRelay0: false,
  supportsCards: false,
  supportsSecurityLevels: false,
  supportsDkCloud: false,
  supportsLocalSerialSend: false,
  serialBauds: Object.freeze([] as number[]) as number[],
  localRelays: false,
  manualRelayRefreshOnly: false,
  liveRelaysMessage: null,
});

const isConnType = (value: unknown): value is ConnType =>
  (CONN_TYPES as readonly unknown[]).includes(value);

const isAreaCodeMode = (value: unknown): value is AreaCodeMode => value === 10 || value === 255;

const boolOrFalse = (value: unknown): boolean => value === true;

const countOrZero = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

/**
 * Returns a fresh, fail-closed `GateCapabilities` object with newly allocated arrays.
 * Missing or invalid booleans default to `false`, numbers to `0`, and arrays to `[]`.
 * `systemFamily` resolves from `raw?.systemFamily` (if valid) -> `fallbackFamily` -> `EMPTY_RESTRICTED_CAPABILITIES.systemFamily`.
 */
export function normalizeGateCapabilities(
  raw?: Partial<GateCapabilities> | null,
  fallbackFamily?: SystemFamily,
): GateCapabilities {
  const input = raw ?? {};
  const systemFamily = isSystemFamily(input.systemFamily)
    ? input.systemFamily
    : isSystemFamily(fallbackFamily)
      ? fallbackFamily
      : EMPTY_RESTRICTED_CAPABILITIES.systemFamily;
  const liveRelaysReason =
    input.liveRelaysReason === 'connection' ||
    input.liveRelaysReason === 'family' ||
    input.liveRelaysReason === 'boardRevision'
      ? input.liveRelaysReason
      : undefined;
  const out: GateCapabilities = {
    systemFamily,
    liveRelays: boolOrFalse(input.liveRelays),
    fullImageSync: boolOrFalse(input.fullImageSync),
    incrementalTransactions: boolOrFalse(input.incrementalTransactions),
    serverInitiated: boolOrFalse(input.serverInitiated),
    maxRelays: countOrZero(input.maxRelays),
    builtInRelays: countOrZero(input.builtInRelays),
    maxDirectorySlots: countOrZero(input.maxDirectorySlots),
    imageSizeBytes: countOrZero(input.imageSizeBytes),
    writesEnabled: boolOrFalse(input.writesEnabled),
    supportsTracker: boolOrFalse(input.supportsTracker),
    supportsElevators: boolOrFalse(input.supportsElevators),
    supportsApb: boolOrFalse(input.supportsApb),
    supportsAreaCodes: boolOrFalse(input.supportsAreaCodes),
    supportsDirDigits: boolOrFalse(input.supportsDirDigits),
    supportsHiddenDirectory: boolOrFalse(input.supportsHiddenDirectory),
    supportsFlashCodes: boolOrFalse(input.supportsFlashCodes),
    supportsCallForward: boolOrFalse(input.supportsCallForward),
    supportsDnd: boolOrFalse(input.supportsDnd),
    supportsBoardEmail: boolOrFalse(input.supportsBoardEmail),
    supportsDeviceTypes: boolOrFalse(input.supportsDeviceTypes),
    supportsResidentTimeZones: boolOrFalse(input.supportsResidentTimeZones),
    entryCodeDigits:
      input.entryCodeDigits === 4 || input.entryCodeDigits === 5 ? input.entryCodeDigits : 0,
    allowedConnTypes: Array.isArray(input.allowedConnTypes)
      ? input.allowedConnTypes.filter(isConnType)
      : [],
    areaCodeModes: Array.isArray(input.areaCodeModes)
      ? input.areaCodeModes.filter(isAreaCodeMode)
      : [],
    supportsOutsideLineDigit: boolOrFalse(input.supportsOutsideLineDigit),
    supportsDownloadStamps: boolOrFalse(input.supportsDownloadStamps),
    supportsMemPlus: boolOrFalse(input.supportsMemPlus),
    supportsRelay0: boolOrFalse(input.supportsRelay0),
    supportsCards: boolOrFalse(input.supportsCards),
    supportsSecurityLevels: boolOrFalse(input.supportsSecurityLevels),
    supportsDkCloud: boolOrFalse(input.supportsDkCloud),
    supportsLocalSerialSend: boolOrFalse(input.supportsLocalSerialSend),
    serialBauds: Array.isArray(input.serialBauds)
      ? input.serialBauds.filter(
          (value): value is number =>
            typeof value === 'number' && Number.isSafeInteger(value) && value > 0,
        )
      : [],
    localRelays: boolOrFalse(input.localRelays),
    manualRelayRefreshOnly: boolOrFalse(input.manualRelayRefreshOnly),
    liveRelaysMessage: typeof input.liveRelaysMessage === 'string' ? input.liveRelaysMessage : null,
  };
  if (liveRelaysReason !== undefined) out.liveRelaysReason = liveRelaysReason;
  return out;
}

export type LogoMode = 'with_name' | 'replace_name';
export type LogoSlot = 'icon' | 'icon_dark' | 'banner' | 'banner_dark';
export type GateRole = 'admin' | 'editor' | 'readonly' | 'resident';

/** Canonical gate summary returned by `GET /api/gates` and embedded in `GET /api/session`. */
export interface GateInfo {
  phoneNumber: string;
  siteName: string;
  addedAt: string;
  role: GateRole;
  logoUrl: string | null;
  logoDarkUrl: string | null;
  bannerUrl: string | null;
  bannerDarkUrl: string | null;
  logoMode: LogoMode;
  logoSlug: string | null;
  customDomain: string | null;
  systemFamily: SystemFamily;
  boardInfo?: BoardInfo | null;
  connType: ConnType;
  capabilities: GateCapabilities;
  /** Relays this gate can open/pulse right now (built-in + enabled Tracker relays). */
  openableRelays: number[];
  /** The board profile inputs as stored (null: Not set / Unknown). */
  boardModel: BoardModel | null;
  boardRevision: BoardRevision | null;
  memPlus: MemPlus | null;
  /** Whether the DK Cloud overlay is enabled. Clients treat anything other than `true` as disabled. */
  dkCloudEnabled?: boolean;
}

/** Why a job failed, where a client offers its own recovery action. */
export type JobErrorCode =
  | 'BOARD_CHANGED_OUT_OF_BAND'
  | 'LOCAL_RELAY_UNCONFIRMED'
  | 'CLOUD_STATE_CONFLICT'
  | 'CLOUD_PARTIAL_APPLY'
  | 'CLOUD_TRANSMIT_UNKNOWN';

/** Authoritative outcome for a DK Cloud send job (`what: 'send'`). */
export type JobSendResult =
  'sent' | 'earlierSendArrived' | 'earlierSendArrivedChangesLeft' | 'stoppedBeforeSend';

/** Recovery action offered by clients for a failed or conflicted DK Cloud operation. */
export type CloudRecoveryAction = 'overwrite' | 'retry' | 'repair_in_portal' | 'check_pull';

/** Sanitized conflict entry for DK Cloud sends (never includes portal IDs, values, or notes). */
export interface CloudConflictItem {
  kind: 'resident' | 'vendor' | 'card' | 'setting' | 'schedule';
  /** Directory code for the conflicted record (`''` when blank on the portal). */
  directoryCode?: string;
  fields: string[];
}

/** `GET G/job`: the gate connection (pull or send), its log lines, and structured progress. */
export interface Job {
  state: 'idle' | 'running' | 'done' | 'failed';
  what?: string;
  phoneNumber?: string;
  user?: string;
  startedAt?: string;
  finishedAt?: string;
  log: string[];
  error?: string;
  errorCode?: JobErrorCode;
  sendResult?: JobSendResult;
  recovery?: CloudRecoveryAction;
  conflicts?: CloudConflictItem[];
  adding?: boolean;
  busyElsewhere?: boolean;
  localSync?: boolean;
  linkOffline?: true;
  percent: number | null;
  phase: string | null;
  accountFenceUntil?: string;
}

/** One changed field within a `SendDiffItem` (carries structured `fieldKey` and `secret` metadata for masking). */
export interface SendDiffField {
  field: string;
  from: string;
  to: string;
  fieldKey?: string;
  secret?: boolean;
}

/** One unsent change in the Send preview (resident, vendor, card, or gate setting). */
export interface SendDiffItem {
  key: string;
  label: string;
  change: 'added' | 'removed' | 'changed';
  fields: SendDiffField[];
}

/** Alias preserving existing `SendChange` name used by `api/` and `web-ui/`. */
export type SendChange = SendDiffItem;

/** One reason a Send is blocked, from the board profile or from DK Cloud. */
export interface SendBlocker {
  source: 'board_profile' | 'dk_cloud';
  code: string;
  change?: SendChange;
  message: string;
}

export type ApiKeyScope =
  | 'gate:read'
  | 'directory:read'
  | 'directory:write'
  | 'transactions:read'
  | 'insights:read'
  | 'history:read'
  | 'settings:read'
  | 'settings:write'
  | 'gate:pull'
  | 'gate:send'
  | 'relays:read'
  | 'relays:trigger'
  | 'schedules:read'
  | 'schedules:write'
  | 'cameras:read'
  | 'cameras:write';

export {
  collectSettingDormancyNotes,
  settingDormancy,
  type DormantNote,
  type DormantReasonCode,
  type DormantScope,
  type SettingDormancy,
  type SettingDormancyContext,
} from './dormancy.ts';
