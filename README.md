# meshpad

meshpad is an end-to-end encrypted collaborative editor with a from-scratch CRDT, WebRTC data channels, offline replay, presence, and encrypted version history.

Version 1.0.0. Author: Kristian Raymund A. Espedido. License: AGPL-3.0-only.

## Why it exists

Most collaborative editors trust the server with plaintext. meshpad encrypts every operation and snapshot with a per-document key, so the server stores ciphertext and can still relay real-time updates. A custom CRDT lets peers edit offline and merge without a central authority.

## Quick start

```bash
npm install
npm run build
npm start
# open http://127.0.0.1:3000
```

Run the test suite with `npm test` and the merge and sync benchmarks with `npm run bench`.

## What is implemented

- Custom RGA sequence CRDT for text with idempotent merge and tombstone GC
- LWW map for document metadata, presence, and cursors
- Per-document XChaCha20-Poly1305 encryption with passphrase-derived keys
- WebRTC data channels with a WebSocket signaling server and relay fallback
- Offline editing with an IndexedDB operation log and replay on reconnect
- Presence cursors, selections, and encrypted version history with restore
- 46 tests covering convergence, encryption, offline replay, signaling, and UI

## How it works

The editor keeps a local CRDT document and an operation log. Every edit becomes a CRDT operation, encrypted with the document key, and applied locally before it is sent. Peers connect over WebRTC data channels; a WebSocket signaling server relays offers, answers, and ICE candidates. When a peer is offline, operations persist in IndexedDB and replay on reconnect. The server stores only ciphertext operations and snapshots, plus room metadata needed for delivery. Version history is a sequence of encrypted snapshots at intervals; restoring a snapshot decrypts it and replaces the local document.

## Measured results

All numbers were measured on the sandbox used to build this release: 2 CPU
cores, 4 GB RAM, Linux 5.10. Raw output and the method are in
`docs/BENCHMARKS.md`.

| Benchmark | Result |
| --- | --- |
| Merge 100,000 operations | 654,979 ops/sec |
| Apply 100,000 into a non-empty replica | 669,536 ops/sec |
| Encode 100,000 operations | 902,679 ops/sec |
| One-edit sync latency | p50 0.41 ms, p95 0.79 ms, p99 1.19 ms |
| Memory per document | about 470 bytes per character |

## Project layout

```
src/crdt/          RGA document and merge
src/crypto/        key derivation, seal, open
src/sync/          transport, signaling, offline log
src/server/        Node WebSocket and HTTP server
src/ui/            editor, presence, history
tests/             convergence, crypto, session, signaling, UI
```

## Development

```bash
npm run build
npm test
```

## Known limitations

- WebRTC is tested between in-process clients, not across real NATs.
- The server sees room membership, message sizes, and timing.
- There is no key rotation or forward secrecy in 1.0.0.
- The editor is plain text with cursors; rich text formatting is not supported.
- The relay peer can see ciphertext metadata and must be trusted for availability.

## License

AGPL-3.0-only. See `LICENSE`. Third-party notices are in `NOTICE` and
`THIRD_PARTY.md`. The project is maintained by Kristian Raymund A. Espedido.
