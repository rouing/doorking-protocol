<div align="center">
  <img src="docs/icon.png" alt="DoorKing Gate Manager" width="96" />
  <h1>DoorKing Gate Manager — Shared Protocol</h1>
  <p><em>Browser-safe TypeScript codecs, Series 30/4E &amp; 1812 byte streams, bridge-host helpers, and API contract types.</em></p>
  <p>
    <a href="https://github.com/rouing/doorking-protocol/actions/workflows/publish.yml"><img src="https://img.shields.io/github/actions/workflow/status/rouing/doorking-protocol/publish.yml?branch=main&amp;style=flat-square&amp;logo=githubactions&amp;logoColor=white&amp;label=CI" alt="CI status" /></a>
    <a href="https://github.com/rouing/doorking-protocol/tags"><img src="https://img.shields.io/github/v/tag/rouing/doorking-protocol?style=flat-square&amp;label=version&amp;color=0078D4" alt="Version" /></a>
    <img src="https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript 7" />
    <a href="https://doorking-protocol.docs7.io"><img src="https://img.shields.io/badge/docs-Docs7-00639b?style=flat-square" alt="Documentation" /></a>
    <img src="https://img.shields.io/github/last-commit/rouing/doorking-protocol?style=flat-square&amp;color=2EA44F" alt="Last commit" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D26-339933?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js >= 26" />
    <img src="https://img.shields.io/badge/Module-ESM-0078D4?style=flat-square" alt="ESM" />
    <img src="https://img.shields.io/badge/Dependencies-Zero%20Runtime-2EA44F?style=flat-square" alt="Zero runtime dependencies" />
  </p>
</div>

---

## Overview

`@rouing/doorking-protocol` is the zero-dependency, browser-safe TypeScript package shared across the DoorKing Gate Manager API, Web UI, and MCP server. It implements the wire-level framing and byte-stream helpers for **Series 30**, **Series 4E**, and **DoorKing 1812** controllers, plus board geometry constants, bridge-host validation helpers, and shared API contract types.

Everything compiles to pure ESM with strict TypeScript declarations and no Node.js runtime imports, so the same code runs in Node.js 26 and desktop browsers using Web Serial.

## Documentation

Subpath guides, wire protocol notes, board geometry references, and contract types live on Docs7:

- **Hosted docs:** [doorking-protocol.docs7.io](https://doorking-protocol.docs7.io) ([AI index: `llms.txt`](https://doorking-protocol.docs7.io/llms.txt))
- **Ecosystem portal:** [doorking-docs.docs7.io](https://doorking-docs.docs7.io)

## Features

- **Zero runtime deps:** Browser-safe ESM, no `node:` imports, `sideEffects: false`.
- **Series 30 / 4E (`./series30`):** Framing, checksums, and memory read/write streams. Sends are refused before any image data is written when the board's firmware cannot store the image's header tail (`UNSUPPORTED_FIRMWARE_TAIL`).
- **DoorKing 1812 (`./series1812`, `./board-1812`):** Streams and board layout constants.
- **Bridge hosts (`./bridge-host`):** `bridgeHost` / `serverHost` normalization and validation.
- **Utilities & contracts (`./stream-utils`, `./contracts`):** Buffer helpers and API types.
- **Dormancy & vectors (`./dormancy`, `./vectors/dormancy.json`):** Board setting dormancy evaluation and cross-language JSON test vectors (v1.7.0).

## Requirements

- **Node.js:** `>= 26`
- **GitHub Packages token:** PAT with `read:packages` scope

## Quick Start

Add the GitHub Packages registry to `~/.npmrc`:

```ini
@rouing:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=<GITHUB_TOKEN_WITH_READ_PACKAGES>
```

Install the package:

```sh
npm install @rouing/doorking-protocol
```

Import the root entrypoint or a focused subpath:

```ts
import { isValidBridgeHost } from '@rouing/doorking-protocol/bridge-host';
import { DATA1812_SIZE } from '@rouing/doorking-protocol/board-1812';
import type { GateCapabilities } from '@rouing/doorking-protocol/contracts';

const validHost = isValidBridgeHost('bridge.example.com');
```

See the [full API and subpath guide](https://doorking-protocol.docs7.io) for stream transport examples and contract definitions.

## Development & Tests

```sh
npm ci
npm run format:check   # Prettier check (npm run format to write)
npm run lint           # eslint . --max-warnings=0
npm run typecheck      # tsc --noEmit on source and test configs
npm run build          # emit dist/*.js and dist/*.d.ts
npm test               # node --test
```

Run `node scripts/validate-docs7.mjs` after editing `docs7/`. Tagged releases (`v*`) run `verify` (including `npm pack --dry-run` and `publint`) and publish to GitHub Packages.

## Contributing

Keep changes browser-safe (no `node:` imports in `src/`), maintain zero runtime dependencies, and add tests for protocol or validation behavior. Run format, lint, typecheck, build, and tests before opening a PR. Never include real site names, hostnames, or phone numbers in fixtures.

## Related Repositories

| Repository                                                                      | Docs                                                                | Description                                          |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------- |
| [`rouing/doorking-api`](https://github.com/rouing/doorking-api)                 | [Docs](https://doorking-api.docs7.io)                               | Fastify REST API, PostgreSQL 18, codecs, OpenAPI 3.1 |
| [`rouing/doorking-webui`](https://github.com/rouing/doorking-webui)             | [Docs](https://doorking-docs.docs7.io/web-ui/overview)              | React 19 + Material 3 PWA with Web Serial            |
| [`rouing/doorking-mcp`](https://github.com/rouing/doorking-mcp)                 | [Docs](https://doorking-mcp.docs7.io)                               | MCP server (stdio & Streamable HTTP, OAuth 2.1)      |
| **[`rouing/doorking-protocol`](https://github.com/rouing/doorking-protocol)**   | [Docs](https://doorking-protocol.docs7.io)                          | Browser-safe Series 30/4E & 1812 streams & types     |
| [`rouing/doorking-android`](https://github.com/rouing/doorking-android)         | [Docs](https://doorking-docs.docs7.io/android/overview)             | Kotlin + Compose app (Android, Wear OS, Auto)        |
| [`rouing/doorking-win`](https://github.com/rouing/doorking-win)                 | [Docs](https://doorking-docs.docs7.io/windows/overview)             | Windows 11 WinUI 3 + .NET 10 client                  |
| [`rouing/doorking-lora-bridge`](https://github.com/rouing/doorking-lora-bridge) | [Docs](https://doorking-docs.docs7.io/bridge/overview-and-variants) | ESP32-P4 RS-232/LoRa USB-to-WSS firmware             |
| [`rouing/doorking-docker`](https://github.com/rouing/doorking-docker)           | [Docs](https://doorking-docs.docs7.io/deploy/compose-and-caddy)     | Docker Compose + Caddy GHCR deployment               |
| [`rouing/doorking-alexa`](https://github.com/rouing/doorking-alexa)             | [Docs](https://doorking-docs.docs7.io/alexa/overview)               | AWS Lambda Alexa Smart Home v3 adapter               |
| [`rouing/doorking-docs`](https://github.com/rouing/doorking-docs)               | [Docs](https://doorking-docs.docs7.io)                              | Unified Docs7 documentation portal                   |

## Disclaimer

This is an independent open-source project and is not affiliated with, endorsed by, or sponsored by DoorKing, Inc. (DKS).

## License

Licensed under the [MIT License](LICENSE).

_Last reviewed: 2027-01-02_
