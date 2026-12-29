/**
 * @module bridge-host
 *
 * Shared DoorKing ESP32-P4 Serial Bridge hostname and URL authority validators (`DC-1`),
 * matching firmware `components/dks_core/src/url_host.c` (`DKS_URL_HOST_MAX = 128`).
 * Pure TypeScript / ECMAScript with zero Node or DOM runtime dependencies.
 */

export const BRIDGE_WS_PATH = '/api/bridge/v1';
export const BRIDGE_URL_HOST_MAX = 128;
export const BRIDGE_HOST_MAX_LEN = 131;

const BRIDGE_HOST_CHAR_RE = /^[a-zA-Z0-9.-]+$/;

/**
 * Validates and normalizes a bridge authority (`host` or `host:443`) per `DC-1` and firmware `url_host.c`:
 * bare host length must be `< 128` bytes BEFORE stripping a single trailing FQDN dot; optional `:443` only
 * (`<= 131` bytes total). Returns the normalized lowercase hostname without `:443` or trailing dot, or `null`.
 */
export function parseBridgeAuthority(authority: string): string | null {
  if (!authority || authority.length > BRIDGE_HOST_MAX_LEN) return null;
  for (let i = 0; i < authority.length; i++) {
    const code = authority.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  if (
    authority.includes('/') ||
    authority.includes('?') ||
    authority.includes('#') ||
    authority.includes('@')
  ) {
    return null;
  }
  const colonIdx = authority.indexOf(':');
  if (colonIdx !== -1 && authority.indexOf(':', colonIdx + 1) !== -1) return null;
  const rawHost = colonIdx === -1 ? authority : authority.slice(0, colonIdx);
  if (rawHost.length === 0 || rawHost.length >= BRIDGE_URL_HOST_MAX) return null;
  const host = rawHost.length > 1 && rawHost.endsWith('.') ? rawHost.slice(0, -1) : rawHost;
  if (host.startsWith('.') || host.startsWith('-') || host.endsWith('.') || host.endsWith('-'))
    return null;
  if (!BRIDGE_HOST_CHAR_RE.test(host) || host.includes('..')) return null;
  if (colonIdx !== -1 && authority.slice(colonIdx + 1) !== '443') return null;
  return host.toLowerCase();
}

/** True when `value` is a valid `DC-1` bridge server host (`host` or `host:443`). */
export function isValidBridgeHost(value: unknown): value is string {
  return typeof value === 'string' && parseBridgeAuthority(value) !== null;
}

/**
 * Extracts the normalized lowercase bridge host from a strict `wss://<host>/api/bridge/v1` URL, or `null`.
 * @deprecated Removed in v2.0.0
 */
export function extractBridgeHostFromWssUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('wss://')) return null;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  if (value.includes('?') || value.includes('#')) return null;
  const slashIdx = value.indexOf('/', 6);
  if (slashIdx === -1 || value.slice(slashIdx) !== BRIDGE_WS_PATH) return null;
  return parseBridgeAuthority(value.slice(6, slashIdx));
}

/**
 * True when `value` is a strict `wss://<valid-dc1-host>/api/bridge/v1` URL.
 * @deprecated Removed in v2.0.0
 */
export function isValidBridgeWssUrl(value: unknown): value is string {
  return extractBridgeHostFromWssUrl(value) !== null;
}

/**
 * Extracts a lowercase hostname from a bridge host or HTTP(S)/WS(S) URL (returns `''` for empty/unparseable input).
 * @deprecated Removed in v2.0.0
 */
export function hostOf(value: string): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  const strict = extractBridgeHostFromWssUrl(trimmed);
  if (strict !== null) return strict;
  const direct = parseBridgeAuthority(trimmed);
  if (direct !== null) return direct;
  try {
    const parsed = new URL(trimmed);
    if (!['wss:', 'ws:', 'https:', 'http:'].includes(parsed.protocol)) return '';
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    return parsed.port && parsed.port !== '443' ? `${host}:${parsed.port}` : host;
  } catch {
    return '';
  }
}
