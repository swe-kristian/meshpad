# Protocol

## Signaling

The client opens a WebSocket to `/signal`. Messages are JSON.

```text
{ "type": "join",  "room": "room-id", "peer": "peer-id" }
{ "type": "offer", "to": "peer-id", "sdp": "..." }
{ "type": "answer","to": "peer-id", "sdp": "..." }
{ "type": "ice",   "to": "peer-id", "candidate": "..." }
{ "type": "leave", "room": "room-id", "peer": "peer-id" }
```

The server tracks room membership and relays offer, answer, and ICE messages
to the named peer. A late joiner receives the room log, which contains the
encrypted operations that were relayed while it was away.

## Data channel

After the WebRTC connection is established, peers send binary operation
frames. A frame is:

```text
version:u8 | agent:u64 | seq:u64 | kind:u8 | origin-left:u64
         | origin-right:u64 | length:u32 | payload[length]
```

The frame is sealed with the document key before it is sent. The receiver
opens it, checks the version, and merges the operations.

## Offline log

Every outgoing operation is appended to IndexedDB with a local sequence
number. On reconnect, the client sends the unacknowledged suffix. An
acknowledgement is a frame with the highest contiguous sequence the peer has
seen. The log is compacted after acknowledgement.

## Snapshots

A snapshot is a sealed frame containing the full document state and the last
operation sequence. Snapshots are taken at a configurable interval and stored
by the server as ciphertext. A restore decrypts the snapshot locally and
replaces the document.

## Errors

A malformed or unauthenticated frame is dropped and counted. The client shows
a decryption error when the key is wrong. A peer that sends too many invalid
frames is disconnected.
