# Product brief: meshpad

## Problem

Most collaborative editors trust the server with plaintext. meshpad encrypts every operation and snapshot with a per-document key, so the server stores ciphertext and can still relay real-time updates. A custom CRDT lets peers edit offline and merge without a central authority.

## Target users

- Teams that need collaborative editing without trusting a server with plaintext.
- Developers studying CRDTs and end-to-end encryption.
- Privacy-conscious users who can run their own signaling server.

## Jobs to be done

- Edit a document with peers in real time.
- Keep the server from reading the document.
- Continue editing offline and merge on reconnect.
- Restore an earlier version without the server seeing it.

## Scope

Text CRDT, per-document encryption, WebRTC sync, signaling, offline replay, presence, version history, and a browser editor.

## Non-goals

Rich text, mobile apps, public rooms, server-side search, and key rotation.

## Success metrics

- Random concurrent edits converge in every permutation.
- 100k-operation merge under 200ms.
- One-edit sync p99 under 2ms in-process.
- 46 tests pass.

## Assumptions

- Peers can reach the signaling server.
- The document key is shared out of band.
- IndexedDB is available for offline storage.

## Risks

- A leaked document key exposes the full history.
- WebRTC may fail without a TURN server.
- The relay peer is a availability single point.

## Release criteria for 1.0.0

All stories in `docs/STORIES.md` are Done with a passing test. The build,
test, and lint commands in the README pass. The benchmark results are recorded
with the environment. The known limitations are documented.
