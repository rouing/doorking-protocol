<div align="center">
  <img src="docs/icon.png" alt="DoorKing Gate Manager" width="96" />
  <h1>DoorKing Gate Manager — Shared Protocol</h1>
  <p><em>Shared browser-safe TypeScript byte streams, 1812 geometry constants, and API contracts</em></p>
  <p>
    <a href="https://github.com/rouing/doorking-protocol/actions/workflows/publish.yml"><img src="https://img.shields.io/github/actions/workflow/status/rouing/doorking-protocol/publish.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI Status" /></a>
    <a href="https://github.com/rouing/doorking-protocol/tags"><img src="https://img.shields.io/github/v/tag/rouing/doorking-protocol?style=flat-square&label=version&color=0078D4" alt="Version" /></a>
    <a href="https://github.com/rouing/doorking-protocol"><img src="https://img.shields.io/github/languages/top/rouing/doorking-protocol?style=flat-square&logo=typescript&logoColor=white&color=3178C6" alt="Top Language: TypeScript" /></a>
    <a href="https://github.com/rouing/doorking-protocol/commits/main"><img src="https://img.shields.io/github/last-commit/rouing/doorking-protocol?style=flat-square&color=2EA44F" alt="Last Commit" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/rouing/doorking-protocol?style=flat-square&color=blue" alt="License: MIT" /></a>
  </p>
  <p>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D26-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 26" /></a>
    <img src="https://img.shields.io/badge/Module-ESM-0078D4?style=flat-square" alt="ESM" />
    <img src="https://img.shields.io/badge/Dependencies-Zero%20Runtime%20Deps-2EA44F?style=flat-square" alt="Zero Runtime Deps" />
  </p>
</div>

---

## About

`@rouing/doorking-protocol` (v1.5.0) is the shared TypeScript/ESM package consumed by the DoorKing Gate Manager API, web UI, and MCP server. It covers wire stream protocols for Series 30 (`1833`/`1834`/`1835`/`1837`/`1838`), Series 4E (`1803PC`/`1815`/`1817`/`1818`, which shares the Series 30 wire protocol), and DoorKing 1812 (`1971`/`1974`).

Everything in this package is browser-safe and relies only on `Uint8Array`, `TextDecoder`, `AbortSignal`, `performance.now()`, `URL`, and standard timers, with zero Node.js or DOM runtime dependencies. Credentialed and server-transport code stays API-only in [`rouing/doorking-api`](https://github.com/rouing/doorking-api): DKS Cloud SOAP, binary board-image codecs, ESP32 bridge WebSocket framing, and the 1812 HTTP relay are not part of this package.

## Features

- Series 30 and Series 4E raw byte-stream handshake, resident and transaction image transfers, clock encoding, and relay code read/write helpers.
- DoorKing 1812 Access Plus framed protocol helpers for handshake, resident/transaction transfers, checksums, and verification ignore ranges.
- Pure numeric and tuple geometry constants for `data1812.bin` (6,144 bytes, 96 blocks of 64 bytes) and cross-family card bounds (`0..65405`).
- Shared ESP32-P4 Serial Bridge host authority validation matching firmware `url_host.c` (bare hostname under 128 bytes, optional `:443`, 131 bytes total max; legacy `wss://` URL helpers remain exported as deprecated until v2.0.0).
- Canonical connection-type lists, system-family guards, and shared API contract types (`GateCapabilities`, `GateInfo`, `BoardInfo`, `Job`, `SendDiffItem`, `ApiKeyScope`).
- Cooperative cancellation via `AbortSignal` on stream reads/writes and factories, structured `ProtocolError` (retryability and optional machine error code), and `runProtocolSession` with cleanup guaranteed before status callbacks.
- Tree-shakeable subpath exports (`sideEffects: false`) for consumers that only need constants, validators, or types.

## Requirements

- Node.js `>= 26` (or a modern browser/runtime with `Uint8Array`, `TextDecoder`, `AbortSignal`, `performance.now()`, and `URL`)
- ESM consumer (`"type": "module"` or bundler with subpath `exports` support)
- GitHub Packages access for the `@rouing` scope (classic personal access token with `read:packages`)

## Installation

Configure your project or user `.npmrc` to point `@rouing` at GitHub Packages with a token that has the `read:packages` scope:

```ini
@rouing:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=<GITHUB_TOKEN_WITH_READ_PACKAGES>
```

For local development, keep the token in `~/.npmrc` (with `chmod 600 ~/.npmrc`) and leave the repo-local `.npmrc` with only the registry line.

Then install the package:

```bash
npm install @rouing/doorking-protocol
```

## Exports

All 7 subpath exports from `package.json`:

| Subpath          | Source                     | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`              | `src/index.ts`             | Re-exports all modules below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `./series30`     | `src/series30-stream.ts`   | Series 30/4E raw byte-stream protocol (`ByteStream`, `StreamFactory`, `Series30Error`, `DEFAULT_SERIES30_TIMING`, `S30`, `handshake`, `pullResidentsImage`, `pullTransactionsImage`, `sendResidentsImage`, `getRelayCodes`, `setRelayCodes`, clock/relay encoders, and `series30VerifyIgnore`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `./series1812`   | `src/series1812-stream.ts` | DoorKing 1812 Access Plus framed protocol (`Series1812Error`, `DEFAULT_SERIES1812_TIMING`, `S1812`, `checksum1812`, `encodeClock1812`, `encodeFrame1812`, `parseHandshake1812`, `handshake1812`, `pullResidents1812`, `pullTransactions1812`, `sendResidents1812`, and `series1812VerifyIgnore`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `./board-1812`   | `src/board-1812.ts`        | Numeric and tuple constants for `data1812.bin` (`SERIES1812_IMAGE_SIZE`, `DATA1812_BLOCK_SIZE`, `DATA1812_BLOCK_COUNT`, `TROUBLESHOOTING_OFFSET`, `TROUBLESHOOTING_SIZE`, `VERIFY_IGNORE_1812`) plus `MIN_CARD_NUMBER` / `MAX_CARD_NUMBER`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `./bridge-host`  | `src/bridge-host.ts`       | Shared ESP32-P4 Serial Bridge host-authority validators matching firmware `url_host.c` (`BRIDGE_WS_PATH`, `BRIDGE_URL_HOST_MAX`, `BRIDGE_HOST_MAX_LEN`, `parseBridgeAuthority`, `isValidBridgeHost`), plus deprecated transitional URL helpers (`extractBridgeHostFromWssUrl`, `isValidBridgeWssUrl`, `hostOf`, removed in v2.0.0).                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `./stream-utils` | `src/stream-utils.ts`      | Shared protocol primitives (`DEFAULT_CLEANUP_WRITE_TIMEOUT_MS`, `ProtocolErrorCode`, `ProtocolError`, `ByteStream`, `StreamFactory`, `ProtocolSessionHooks`, `runProtocolSession`, `toError`, `safeCall`, `normalizeAbortError`, `withTimeout`, `hexByte`, `checkAborted`, `sleepAbortable`, `concatBytes`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `./contracts`    | `src/contracts.ts`         | Connection-type and family lists/guards (`SOAP_CONN_TYPES`, `DIRECT_CONN_TYPES`, `CLIENT_CONN_TYPES`, `CONN_TYPES`, `isDirectConnType`, `isSoapConnType`, `isClientConnType`, `SYSTEM_FAMILIES`, `isSystemFamily`, `GATE_SETTING_KINDS`), capability helpers (`EMPTY_RESTRICTED_CAPABILITIES`, `normalizeGateCapabilities`), and shared API types (`GateCapabilities`, `GateInfo`, `BoardInfo`, `BoardNotice`, `BoardModel`, `BoardRevision`, `MemPlus`, `AreaCodeMode`, `GateSettingKind`, `GateSettingOption`, `LiveRelaysReason`, `Job`, `JobErrorCode`, `CloudRecoveryAction`, `CloudConflictItem`, `SendDiffField`, `SendDiffItem`, `SendChange`, `SendBlocker`, `LogoMode`, `LogoSlot`, `GateRole`, `ApiKeyScope`). Deprecated `isGateSettingKind` is scheduled for removal in v2.0.0. |

## Usage

Implement `ByteStream` over your transport (TCP socket, RS-232 serial port, ESP32 bridge, or Web Serial), then pass a factory that opens a fresh link per attempt:

```ts
import {
  isDirectConnType,
  pullResidents1812,
  pullResidentsImage,
  type ByteStream,
} from '@rouing/doorking-protocol';

async function openLink(): Promise<ByteStream> {
  // Return a duplex link with read(count, timeoutMs), write(data), drain(durationMs), and close().
  throw new Error('Replace with your transport implementation');
}

const connType: string = 'network_tcp';
if (!isDirectConnType(connType)) {
  throw new Error(`Unsupported direct link type: ${connType}`);
}

// Series 30 / 4E: returns the 131,072-byte board image.
const s30Image = await pullResidentsImage(openLink, {
  masterCode: '1234',
  onStatus: (line) => console.log(line),
});

// DoorKing 1812: returns the 6,144-byte data1812.bin image and handshake boardInfo.
const { data: s1812Image, boardInfo } = await pullResidents1812(openLink, {
  masterCode: '1234',
  mode: 'network', // or 'serial'
  onProgress: (percent) => console.log(`${percent}%`),
});

console.log(s30Image.byteLength, s1812Image.byteLength, boardInfo.fwRev);
```

Import individual subpaths (for example `@rouing/doorking-protocol/contracts` or `@rouing/doorking-protocol/board-1812`) when you do not need the stream protocol code.

## Development & Tests

```bash
npm ci
npm run format:check
npm run lint
npm run typecheck
npm run build
npm test
```

| Script           | Command                                                      | Description                                                      |
| ---------------- | ------------------------------------------------------------ | ---------------------------------------------------------------- |
| `clean`          | `rm -rf dist`                                                | Removes compiled output.                                         |
| `build`          | `tsc -p tsconfig.json`                                       | Emits JS, `.d.ts`, declaration maps, and source maps to `dist/`. |
| `typecheck`      | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.test.json` | Type-checks library and test configurations.                     |
| `lint`           | `eslint . --max-warnings=0`                                  | Lints TypeScript and JS files with zero warnings allowed.        |
| `format`         | `prettier --write .`                                         | Formats source, tests, and Markdown with Prettier.               |
| `format:check`   | `prettier --check .`                                         | Verifies Prettier formatting without modifying files.            |
| `test`           | `node --test`                                                | Runs tests with Node's built-in test runner.                     |
| `prepack`        | `npm run clean && npm run build`                             | Cleans and builds before packing a tarball.                      |
| `prepublishOnly` | `npm run build && npm test`                                  | Builds and runs tests before `npm publish`.                      |

CI and publishing are split into two jobs in `.github/workflows/publish.yml` on Node 26:

- **`verify` (every push to `main` and pull request):** runs `npm ci`, checks that the TypeScript 7 `tsc` binary is active, then runs `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`, a clean-tree `npm pack --dry-run` export check, a clean-tree `npm publish --dry-run`, and `publint` on the packed tarball.
- **`publish` (`v*` tags and manual `workflow_dispatch` from `main`):** depends on `verify`, checks that the release tag matches `package.json` version (for example `v1.5.0`), and publishes `@rouing/doorking-protocol` to `https://npm.pkg.github.com`.

To skip the initial formatting commit in `git blame`:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

## Contributing

Issues and pull requests are welcome. Before opening a pull request, run `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test`, and keep the package free of Node.js or DOM runtime dependencies. Do not include private site names, live hostnames, real phone numbers, or credentials in code, tests, or docs.

## Related Repositories

| Repository                                                                      | Description                                                                                                                                       |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`rouing/doorking-api`](https://github.com/rouing/doorking-api)                 | Headless Fastify REST API, PostgreSQL 18 store, DKS Cloud SOAP & direct transports, Series 30 / 4E / 1812 binary codecs, and OpenAPI docs         |
| [`rouing/doorking-webui`](https://github.com/rouing/doorking-webui)             | React 19 + Material 3 (`floor/material`) + Vite 8 PWA with Web Serial (`local_serial`) and live bridge provisioning                               |
| [`rouing/doorking-mcp`](https://github.com/rouing/doorking-mcp)                 | REST-backed MCP server (`@rouing/doorking-mcp`) with stdio & Streamable HTTP, OAuth 2.1, and per-relay scopes                                     |
| **[`rouing/doorking-protocol`](https://github.com/rouing/doorking-protocol)**   | Shared browser-safe TypeScript package (`@rouing/doorking-protocol`) for Series 30/4E & 1812 byte streams, bridge-host helpers, and API contracts |
| [`rouing/doorking-android`](https://github.com/rouing/doorking-android)         | Native Kotlin + Jetpack Compose Material 3 app for Android, Wear OS widgets, Android Auto, and AppFunctions                                       |
| [`rouing/doorking-win`](https://github.com/rouing/doorking-win)                 | Native Windows 11 WinUI 3 + Windows App SDK + .NET 10 desktop client (ARM64 & x64)                                                                |
| [`rouing/doorking-lora-bridge`](https://github.com/rouing/doorking-lora-bridge) | ESP32-P4 Rev 3.x RS-232/LoRa USB-to-WSS bridge firmware (ESP-IDF v6.1.1; `p4-eth`, `p4-wifi6`, `p4-nano`)                                         |
| [`rouing/doorking-docker`](https://github.com/rouing/doorking-docker)           | Public Docker Compose + Caddy On-Demand TLS deployment consuming multi-arch GHCR images                                                           |

## Disclaimer

DoorKing Gate Manager is an independent open-source project and is not affiliated with, endorsed by, or sponsored by DoorKing, Inc. (DKS).

## License

Licensed under the [MIT License](LICENSE).

_Last reviewed: 2026-12-29_
