# Changelog

All notable changes to meshpad are documented here. The format follows Keep a
Changelog 1.1 and the project uses Semantic Versioning.

## [1.0.0] - 2026-12-01

### Added

- Custom RGA sequence CRDT for text with idempotent merge and tombstone GC
- LWW map for document metadata, presence, and cursors
- Per-document XChaCha20-Poly1305 encryption with passphrase-derived keys
- WebRTC data channels with a WebSocket signaling server and relay fallback
- Offline editing with an IndexedDB operation log and replay on reconnect
- Presence cursors, selections, and encrypted version history with restore
- 46 tests covering convergence, encryption, offline replay, signaling, and UI

### Known limitations

- WebRTC is tested between in-process clients, not across real NATs.
- The server sees room membership, message sizes, and timing.
- There is no key rotation or forward secrecy in 1.0.0.
- The editor is plain text with cursors; rich text formatting is not supported.
- The relay peer can see ciphertext metadata and must be trusted for availability.
