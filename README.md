# @rouing/doorking-protocol

Shared TypeScript/ESM package for DoorKing Series 30 and Series 1812 wire stream protocols, 1812 board geometry constants, stream helpers, and API contract types. It has zero Node or DOM runtime dependencies (`Uint8Array`, `TextDecoder`, `AbortSignal`, and timers only) and is shared across DoorKing's API, web UI, and MCP server.

## Requirements

- Node.js `>= 24` (or a modern browser/runtime with `Uint8Array`, `TextDecoder`, and `AbortSignal`)
- ESM consumer (`"type": "module"` or bundler with subpath `exports` support)
- Access to GitHub Packages for the `@rouing` scope

## Installation

Point the `@rouing` scope at GitHub Packages in your project `.npmrc`:

```ini
@rouing:registry=https://npm.pkg.github.com
```

Then install the package:

```bash
npm install @rouing/doorking-protocol
```

## Subpath exports

| Subpath | Source | Purpose |
| --- | --- | --- |
| `.` | `src/index.ts` | Re-exports all modules below. |
| `./series30` | `src/series30-stream.ts` | Series 30 raw byte-stream protocol (`ByteStream`, `StreamFactory`, `Series30Error`, `DEFAULT_SERIES30_TIMING`, `S30`, `handshake`, `pullResidentsImage`, `pullTransactionsImage`, `sendResidentsImage`, `getRelayCodes`, `setRelayCodes`, clock/relay encoders, and `series30VerifyIgnore`). |
| `./series1812` | `src/series1812-stream.ts` | Series 1812 Access Plus framed protocol (`Series1812Error`, `DEFAULT_SERIES1812_TIMING`, `S1812`, `checksum1812`, `encodeClock1812`, `encodeFrame1812`, `parseHandshake1812`, `handshake1812`, `pullResidents1812`, `pullTransactions1812`, `sendResidents1812`, and `series1812VerifyIgnore`). |
| `./board-1812` | `src/board-1812.ts` | Pure numeric and tuple constants for `data1812.bin` (`SERIES1812_IMAGE_SIZE`, `DATA1812_BLOCK_SIZE`, `DATA1812_BLOCK_COUNT`, `TROUBLESHOOTING_OFFSET`, `TROUBLESHOOTING_SIZE`, `VERIFY_IGNORE_1812`) plus `MIN_CARD_NUMBER` / `MAX_CARD_NUMBER`. |
| `./bridge-host` | `src/bridge-host.ts` | Shared ESP32-P4 Serial Bridge `DC-1` host & WSS URL validators (`BRIDGE_WS_PATH`, `BRIDGE_URL_HOST_MAX`, `BRIDGE_HOST_MAX_LEN`, `parseBridgeAuthority`, `isValidBridgeHost`, `extractBridgeHostFromWssUrl`, `isValidBridgeWssUrl`, `hostOf`). |
| `./stream-utils` | `src/stream-utils.ts` | Low-level helpers (`hexByte`, `checkAborted`, `sleepAbortable`, `concatBytes`). |
| `./contracts` | `src/contracts.ts` | Canonical connection-type and system-family lists/guards (`CONN_TYPES`, `isDirectConnType`, `isSoapConnType`, `isClientConnType`, `SYSTEM_FAMILIES`, `isSystemFamily`) and API types (`GateCapabilities`, `GateInfo`, `BoardInfo`, `Job`, `SendDiffItem`, `ApiKeyScope`). |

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

// Series 30: returns the 131,072-byte board image.
const s30Image = await pullResidentsImage(openLink, {
  masterCode: '1234',
  onStatus: (line) => console.log(line),
});

// Series 1812: returns the 6,144-byte data1812.bin image and handshake boardInfo.
const { data: s1812Image, boardInfo } = await pullResidents1812(openLink, {
  masterCode: '1234',
  mode: 'network', // or 'serial'
  onProgress: (percent) => console.log(`${percent}%`),
});

console.log(s30Image.byteLength, s1812Image.byteLength, boardInfo.fwRev);
```

You can also import individual subpaths (for example `@rouing/doorking-protocol/contracts` or `@rouing/doorking-protocol/board-1812`) when you do not need the stream protocol code.

## Development

```bash
npm ci
npm run typecheck
npm run build
npm test
```

| Script | Command | Description |
| --- | --- | --- |
| `clean` | `rm -rf dist` | Removes compiled output. |
| `typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.test.json` | Type-checks library and test configurations. |
| `build` | `tsc -p tsconfig.json` | Emits JS, `.d.ts`, declaration maps, and source maps to `dist/`. |
| `test` | `node --test` | Runs tests with Node's built-in test runner. |
| `prepublishOnly` | `npm run clean && npm run build && npm test` | Cleans, builds, and runs tests before `npm publish`. |

## Release and publishing

`.github/workflows/publish.yml` handles CI verification and publishing on Node 24:

1. Pushes to `main` run the `verify` job (`npm ci`, `npm run typecheck`, `npm run build`, `npm test`).
2. Pushing a `v*` tag (or running the workflow manually via `workflow_dispatch`) runs `verify`, then publishes `@rouing/doorking-protocol` to `https://npm.pkg.github.com` using `GITHUB_TOKEN`.

Bump `version` in `package.json`, commit on `main`, and push a matching `v<version>` tag to publish a new release.

## License

MIT. See [LICENSE](LICENSE).
