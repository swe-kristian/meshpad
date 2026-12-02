/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { toBase64Url, fromBase64Url } from '../util/bytes.js';
import { KEY_BYTES, type Key } from './secretbox.js';
import { DEFAULT_KDF, encodeKdfParams, decodeKdfParams, newSalt } from './kdf.js';

export interface ShareParts {
  room: string;
  key: Key | null;
  kdf: string | null;
}

export function keyToFragment(key: Key): string {
  return toBase64Url(key);
}

export function keyFromFragment(fragment: string): Key {
  const bytes = fromBase64Url(fragment);
  if (bytes.length !== KEY_BYTES) {
    throw new Error(`share key must be ${KEY_BYTES} bytes, got ${bytes.length}`);
  }
  return bytes;
}

export function buildShareUrl(baseUrl: string, roomId: string, key: Key): string {
  return `${baseUrl}/r/${encodeURIComponent(roomId)}#k=${keyToFragment(key)}`;
}

export function buildPassphraseUrl(baseUrl: string, roomId: string): string {
  const params = encodeKdfParams({ ...DEFAULT_KDF, salt: newSalt() });
  return `${baseUrl}/r/${encodeURIComponent(roomId)}#p=${params}`;
}

export function parseShareUrl(url: string): ShareParts {
  const parsed = new URL(url);
  const match = parsed.pathname.match(/\/r\/([^/]+)/);
  const room = match === null ? (parsed.searchParams.get('room') ?? '') : decodeURIComponent(match[1] ?? '');
  const hash = parsed.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const keyPart = params.get('k');
  if (keyPart !== null) {
    return { room, key: keyFromFragment(keyPart), kdf: null };
  }
  const passPart = params.get('p');
  if (passPart !== null) {
    decodeKdfParams(passPart);
    return { room, key: null, kdf: passPart };
  }
  return { room, key: null, kdf: null };
}

export function roomFromPath(pathname: string): string {
  const match = pathname.match(/\/r\/([^/]+)/);
  return match === null ? '' : decodeURIComponent(match[1] ?? '');
}
