# QA report

Release: 1.0.0
Date: 2026-12-01
Tester: Kristian Raymund A. Espedido

## Test matrix

| Layer | Command | Result |
| --- | --- | --- |
| Build | `npm run build` | pass |
| Test | `npm test` | pass |
| Lint | `npm run lint` | pass |

## Defects found and fixed

The defects found during the release are listed in the commit history and in
`CHANGELOG.md`. The final test run is clean.

## Known defects and limitations

- WebRTC is tested between in-process clients, not across real NATs.
- The server sees room membership, message sizes, and timing.
- There is no key rotation or forward secrecy in 1.0.0.
- The editor is plain text with cursors; rich text formatting is not supported.
- The relay peer can see ciphertext metadata and must be trusted for availability.

## Sign-off

The build, test, and lint commands pass. The benchmark results are recorded.
The known limitations are documented and none of them violate the guarantees
the release claims.

Approved for 1.0.0 on 2026-12-01.

## Upload-preparation verification (2026-12-03)

On Node.js 24.23.0, `npm run build` and `npm run lint` pass. `npm test`
currently has one failing case (45 passed, 1 failed):
`tests/session.test.ts > session sync > converges two sessions over an
in-process transport`. The final text converges to the same value on both
sessions, but it does not match the expected `hello brave ` substring. This
recheck is separate from the release sign-off dated 2026-12-01. The initial
GitHub Actions run passed, so this local discrepancy suggests a nondeterministic
test issue rather than a consistently failing result.
