# API reference

The client exposes a `Document` API: `apply(op)`, `merge(remote)`, `encrypt(key)`, `decrypt(box, key)`, and `history()`. The signaling server accepts WebSocket messages `join`, `offer`, `answer`, `ice`, and `leave`. The HTTP server serves the built client and `/health`.

## Errors

Errors are returned as typed values or non-zero exit codes. See the source
for the exact error names and the README for the client-visible behavior.
