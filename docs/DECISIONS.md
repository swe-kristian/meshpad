# Architecture decision records

## ADR-0001: RGA sequence CRDT

Status: accepted for 1.0.0.

Context. Text needs a CRDT that supports insert and delete with convergence and reasonable metadata.

Decision. Use a Replicated Growable Array with idempotent merge and tombstone garbage collection.

Consequences. Convergence is guaranteed for the same operation set. Metadata grows with history until GC. The implementation is original and tested with random permutations.

## ADR-0002: XChaCha20-Poly1305 secretbox

Status: accepted for 1.0.0.

Context. Operations and snapshots must be confidential and authenticated with a per-document key.

Decision. Use a 24-byte nonce and a 32-byte key with the secretbox construction from tweetnacl and noble ciphers.

Consequences. The server sees ciphertext only. Nonce reuse would be catastrophic; the code generates a random nonce per message. Keys are not rotated in 1.0.0.

## ADR-0003: WebRTC star with relay fallback

Status: accepted for 1.0.0.

Context. Direct peer-to-peer data channels are preferred but NAT traversal often fails.

Decision. Use a star topology where the first peer relays for peers that cannot connect directly, with a WebSocket signaling server.

Consequences. Most sessions work without a TURN server. The relay peer sees ciphertext, not plaintext. A full mesh is not attempted in 1.0.0.

## ADR-0004: IndexedDB operation log

Status: accepted for 1.0.0.

Context. Offline edits must survive a reload and replay on reconnect.

Decision. Persist every outgoing operation in IndexedDB with a monotonically increasing sequence number and replay in order.

Consequences. Offline editing works across reloads. Storage grows until the log is compacted after acknowledgement. Private browsing can block IndexedDB.

## ADR-0005: Encrypted snapshots

Status: accepted for 1.0.0.

Context. Version history must not expose plaintext to the server.

Decision. Take encrypted snapshots at a configurable interval and store them as ciphertext with the document key.

Consequences. Restore decrypts locally. The server cannot inspect history. Snapshots consume storage and are not deduplicated.

## ADR-0006: Vanilla TypeScript UI

Status: accepted for 1.0.0.

Context. The editor needs to work without a large frontend framework and must be easy to audit.

Decision. Build the UI with TypeScript, Vite, and a small amount of DOM code.

Consequences. The bundle is small and the data flow is visible. Rich text editing is limited to plain text with presence and history.
