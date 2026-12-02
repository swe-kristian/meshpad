# Operations

## Build and install

```bash
npm run build
```

## Run

```bash
npm start
```

## Configuration

The server reads `PORT` (default 3000) and `MESHPAD_ORIGIN` (default http://127.0.0.1:3000) from the environment. The client uses the same origin for the WebSocket signaling endpoint.

## Backup and recovery

The server stores ciphertext under `data/`. Copy the directory while the server is stopped. A backup without the document key is unreadable, which is the point. Keep the passphrase or key in a separate secret store.

## Monitoring

The server exposes `/health` and logs room joins, leaves, and relay errors. The client shows connection state and offline status in the toolbar.

## Troubleshooting

If two peers do not sync, check that both used the same share link and that the signaling WebSocket is reachable. If a peer cannot decrypt, the key or passphrase is wrong. If offline edits disappear, check that IndexedDB is available and not in private mode.

## Upgrade

Stop the process, replace the binary, and restart. The on-disk format is
versioned; a newer build refuses an incompatible format rather than guessing.
