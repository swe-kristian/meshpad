# Security

## Threat model

meshpad assumes an honest-but-curious server and a network attacker who can
read and modify traffic. The server follows the protocol but may store and
inspect everything it receives. Peers without the document key are also
adversarial: they can send malformed operations and must not be able to read
the document.

## Key hierarchy

- A document key is 32 bytes, generated locally with a cryptographically
  secure random source.
- The key is shared through the URL fragment or derived from a passphrase with
  Argon2id. The URL fragment is never sent to the server.
- Operations and snapshots are sealed with XChaCha20-Poly1305 and a random
  24-byte nonce. The nonce is stored with the ciphertext.

## What the server sees

- Room identifiers and membership.
- Message sizes and timing.
- Ciphertext of operations and snapshots.
- The public signaling metadata needed to establish WebRTC connections.

The server does not see plaintext, editor content, cursors, or history.

## What a peer sees

A peer with the document key sees the document. A peer without the key sees
ciphertext and signaling metadata. The client rejects a frame that fails
authentication.

## Limitations

- There is no key rotation or forward secrecy. A leaked key exposes the full
  history.
- The relay peer can drop or delay messages; availability depends on the relay.
- Metadata is not encrypted in 1.0.0.
- WebRTC is tested in-process, not across real NATs. A TURN server is not
  bundled.

## Reporting

Email security@kristian-espedido.github.io. Do not open a public issue for a
vulnerability.
