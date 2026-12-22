/**
 * @module contracts
 *
 * Canonical DoorKing API contract types and connection/family guards shared by `api/`, `web-ui/`, and `mcp/`.
 * Pure TypeScript / ECMAScript with zero Node or DOM runtime dependencies.
 */

/** How the gate is reached through DKS Cloud (DoorKing32's DKS communication types). */
export const SOAP_CONN_TYPES = ['dks_cellular', 'dks_data_ip', 'dks_voip', 'im_server_modem'] as const;
/** Direct links from the server (DoorKing32's "Network", "RS-232 Direct", and ESP32 Serial Bridge). */
export const DIRECT_CONN_TYPES = ['network_tcp', 'rs232', 'serial_bridge'] as const;
/** Client-bridged links (e.g. desktop browser Web Serial API): transfers run through `/local-sync/*` leases. */
export const CLIENT_CONN_TYPES = ['local_serial'] as const;
export const CONN_TYPES = [...SOAP_CONN_TYPES, ...DIRECT_CONN_TYPES, ...CLIENT_CONN_TYPES] as const;

export type ConnType = (typeof CONN_TYPES)[number];
export type SoapConnType = (typeof SOAP_CONN_TYPES)[number];
export type DirectConnType = (typeof DIRECT_CONN_TYPES)[number];
export type ClientConnType = (typeof CLIENT_CONN_TYPES)[number];

/** True for the direct (non-DKS-Cloud) connection types. */
export const isDirectConnType = (connType: unknown): connType is DirectConnType =>
  (DIRECT_CONN_TYPES as readonly unknown[]).includes(connType);

/** True for the DKS Cloud connection types. */
export const isSoapConnType = (connType: unknown): connType is SoapConnType =>
  (SOAP_CONN_TYPES as readonly unknown[]).includes(connType);

/** True for client-bridged connection types (e.g. browser Web Serial). */
export const isClientConnType = (connType: unknown): connType is ClientConnType =>
  (CLIENT_CONN_TYPES as readonly unknown[]).includes(connType);

export const SYSTEM_FAMILIES = ['series30', 'series4e', 'series1812'] as const;
export type SystemFamily = (typeof SYSTEM_FAMILIES)[number];

/** True when `value` is a recognized DoorKing hardware system family. */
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
export type BoardModel = '1833' | '1834' | '1835' | '1837' | '1838' | '1803PC' | '1815' | '1817' | '1818';

/** A board revision letter ('Z' stands for "Z or higher"). */
export type BoardRevision =
  | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K' | 'L' | 'M'
  | 'N' | 'O' | 'P' | 'Q' | 'R' | 'S' | 'T' | 'U' | 'V' | 'W' | 'X' | 'Y' | 'Z';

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

/** True when `value` is a recognized DoorKing gate setting kind. */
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
}

/** Why a job failed, where a client offers its own recovery action. */
export type JobErrorCode = 'BOARD_CHANGED_OUT_OF_BAND';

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
  adding?: boolean;
  busyElsewhere?: boolean;
  localSync?: boolean;
  linkOffline?: true;
  percent: number | null;
  phase: string | null;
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

export type ApiKeyScope =
  | 'gate:read'
  | 'directory:read' | 'directory:write'
  | 'transactions:read' | 'insights:read' | 'history:read'
  | 'settings:read' | 'settings:write'
  | 'gate:pull' | 'gate:send'
  | 'relays:read' | 'relays:trigger'
  | 'schedules:read' | 'schedules:write'
  | 'cameras:read' | 'cameras:write';
