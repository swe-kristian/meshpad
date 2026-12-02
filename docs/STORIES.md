# Stories

Status is Done only when the named test passes.

## E1: Delivered behavior

### Story 1.1: Custom RGA sequence CRDT for text with idempotent merge and tombstone GC

As a user, I want custom rga sequence crdt for text with idempotent merge and tombstone gc so that the project delivers its promised
behavior.

Acceptance criteria:
- Given the feature's input, when it runs, then its output matches the
  documented contract.
- The named test in `docs/QA-REPORT.md` passes.

Tests: the test binary that covers this feature.

### Story 2.1: LWW map for document metadata, presence, and cursors

As a user, I want lww map for document metadata, presence, and cursors so that the project delivers its promised
behavior.

Acceptance criteria:
- Given the feature's input, when it runs, then its output matches the
  documented contract.
- The named test in `docs/QA-REPORT.md` passes.

Tests: the test binary that covers this feature.

### Story 3.1: Per-document XChaCha20-Poly1305 encryption with passphrase-derived keys

As a user, I want per-document xchacha20-poly1305 encryption with passphrase-derived keys so that the project delivers its promised
behavior.

Acceptance criteria:
- Given the feature's input, when it runs, then its output matches the
  documented contract.
- The named test in `docs/QA-REPORT.md` passes.

Tests: the test binary that covers this feature.

### Story 4.1: WebRTC data channels with a WebSocket signaling server and relay fallback

As a user, I want webrtc data channels with a websocket signaling server and relay fallback so that the project delivers its promised
behavior.

Acceptance criteria:
- Given the feature's input, when it runs, then its output matches the
  documented contract.
- The named test in `docs/QA-REPORT.md` passes.

Tests: the test binary that covers this feature.

### Story 5.1: Offline editing with an IndexedDB operation log and replay on reconnect

As a user, I want offline editing with an indexeddb operation log and replay on reconnect so that the project delivers its promised
behavior.

Acceptance criteria:
- Given the feature's input, when it runs, then its output matches the
  documented contract.
- The named test in `docs/QA-REPORT.md` passes.

Tests: the test binary that covers this feature.

### Story 6.1: Presence cursors, selections, and encrypted version history with restore

As a user, I want presence cursors, selections, and encrypted version history with restore so that the project delivers its promised
behavior.

Acceptance criteria:
- Given the feature's input, when it runs, then its output matches the
  documented contract.
- The named test in `docs/QA-REPORT.md` passes.

Tests: the test binary that covers this feature.

### Story 7.1: 46 tests covering convergence, encryption, offline replay, signaling, and UI

As a user, I want 46 tests covering convergence, encryption, offline replay, signaling, and ui so that the project delivers its promised
behavior.

Acceptance criteria:
- Given the feature's input, when it runs, then its output matches the
  documented contract.
- The named test in `docs/QA-REPORT.md` passes.

Tests: the test binary that covers this feature.


## E2: Verification

### Story 2.1: build and test
As a maintainer, I want one command that builds and one that tests.

Acceptance criteria:
- `npm run build` succeeds.
- `npm test` succeeds.

### Story 2.2: benchmark
As a maintainer, I want a reproducible benchmark.

Acceptance criteria:
- The benchmark command in `docs/BENCHMARKS.md` runs.
- The result is recorded with the environment.
