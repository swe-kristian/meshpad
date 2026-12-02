# Architecture

## Context

The editor keeps a local CRDT document and an operation log. Every edit becomes a CRDT operation, encrypted with the document key, and applied locally before it is sent. Peers connect over WebRTC data channels; a WebSocket signaling server relays offers, answers, and ICE candidates. When a peer is offline, operations persist in IndexedDB and replay on reconnect. The server stores only ciphertext operations and snapshots, plus room metadata needed for delivery. Version history is a sequence of encrypted snapshots at intervals; restoring a snapshot decrypts it and replaces the local document.

## Components

`src/crdt` is the RGA document, operations, and merge. `src/crypto` handles key derivation, seal, and open. `src/sync` is the transport, signaling, and offline log. `src/server` is the Node WebSocket signaling server. `src/ui` is the editor, toolbar, presence, and history panel. `tests` covers convergence, crypto, sessions, signaling, and UI.

## Data flow

Edit -> local apply -> encrypt -> send over data channel -> peer decrypt -> merge -> render. Offline edit -> append to IndexedDB -> replay on reconnect -> merge. History -> encrypted snapshot -> restore -> decrypt -> replace.

## Consistency and failure model

The RGA gives strong eventual consistency: replicas that see the same operations converge, regardless of order. Encryption is per operation and per snapshot; a wrong key fails authentication. The server never sees plaintext, but it can see room membership, message sizes, and timing.

## Security

The threat model assumes an honest-but-curious server and compromised peers without the document key. Keys are derived with Argon2id from a passphrase or exchanged out of band. The server stores ciphertext only. Metadata is not encrypted in 1.0.0. Forward secrecy is not provided; a leaked key exposes the document history.

## Performance model

The benchmark merges 100,000 operations in about 153ms, applies 100,000 into a non-empty replica in about 149ms, and encodes at about 900,000 ops/sec. A one-edit sync frame has p50 0.41ms, p95 0.79ms, and p99 1.19ms between two in-process clients. Memory is about 470 bytes per character.

## ADR index

- ADR-0001: RGA sequence CRDT
- ADR-0002: XChaCha20-Poly1305 secretbox
- ADR-0003: WebRTC star topology with relay fallback
- ADR-0004: IndexedDB operation log
- ADR-0005: encrypted snapshots at intervals
- ADR-0006: server-rendered vanilla TypeScript UI
