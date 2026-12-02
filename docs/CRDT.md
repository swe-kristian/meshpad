# CRDT design

## Document model

A document is a sequence of characters identified by a `(agent, seq)` pair.
The agent is a random 64-bit identifier created per replica; the sequence
number increases monotonically per agent. Each character carries a tombstone
flag and an optional format span.

Insert places a new character after a left origin and before a right origin.
The origins are character identities, not offsets, so concurrent inserts at the
same position have a deterministic order: the higher agent ID wins when both
origins are equal.

Delete marks a range as tombstones. The characters stay in the sequence so
concurrent inserts can still reference them. A garbage collection pass removes
a tombstone only when every replica has acknowledged the deletion.

## Merge

`merge(remote)` applies every operation in causal order. An operation is
idempotent: applying it twice does not change the document. The merge compares
the remote sequence with the local sequence and inserts the missing characters
at the position implied by their origins. Deletes are applied when their
causality is satisfied.

The invariant is strong eventual consistency: replicas that have seen the same
set of operations have the same visible text. The test suite generates random
concurrent edits, applies them in every permutation, and compares the visible
text.

## Encoding

An operation frame is a versioned binary record:

```text
version:u8 | agent:u64 | seq:u64 | kind:u8 | origin-left:u64 | origin-right:u64
         | length:u32 | payload[length]
```

The payload is UTF-8 text for an insert and a range for a delete. A frame is
encrypted with the document key before it leaves the device. The codec
checksums the frame and rejects an unknown version.

## Complexity

- Insert and delete are O(log n) for the position index plus O(k) for the
  characters touched.
- Merge is O(n + m) in the number of operations.
- Memory is about 470 bytes per character in the current implementation,
  including the operation log and the text buffer. A production version would
  compress the operation log and share unchanged spans.

## Garbage collection

A tombstone is collectable when the deletion is causally stable: every replica
has seen the delete. The document tracks the minimum acknowledged sequence per
agent. The GC runs after a merge and removes stable tombstones. The test suite
checks that GC does not change the visible text.
