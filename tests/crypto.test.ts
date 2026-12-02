// Copyright (c) 2026 Kristian Raymund A. Espedido
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { CryptoError, generateKey, open, seal, sealString, openString } from '../src/crypto/secretbox.js';
import { deriveKey, DEFAULT_KDF, encodeKdfParams, decodeKdfParams, newSalt } from '../src/crypto/kdf.js';
import { buildShareUrl, parseShareUrl, buildPassphraseUrl, keyFromFragment, keyToFragment } from '../src/crypto/share.js';
import { decodeOps, encodeOps } from '../src/crdt/codec.js';
import { Doc, newAgent } from '../src/crdt/doc.js';
import { utf8Encode } from '../src/util/bytes.js';

describe('secretbox', () => {
  it('round-trips bytes and strings', () => {
    const key = generateKey();
    const plaintext = utf8Encode('top secret document');
    const sealed = seal(key, plaintext);
    expect(sealed.length).toBe(24 + plaintext.length + 16);
    expect(Array.from(open(key, sealed))).toEqual(Array.from(plaintext));
    const text = openString(key, sealString(key, 'hello veil'));
    expect(text).toBe('hello veil');
  });

  it('fails authentication with the wrong key', () => {
    const sealed = sealString(generateKey(), 'secret');
    expect(() => openString(generateKey(), sealed)).toThrow(CryptoError);
    expect(() => openString(generateKey(), sealed)).toThrow(/authentication failed/);
  });

  it('fails authentication when ciphertext is tampered', () => {
    const key = generateKey();
    const sealed = seal(key, utf8Encode('attack at dawn'));
    sealed[sealed.length - 1] = (sealed[sealed.length - 1] ?? 0) ^ 0x01;
    expect(() => open(key, sealed)).toThrow(CryptoError);
  });

  it('fails authentication when associated data changes', () => {
    const key = generateKey();
    const sealed = seal(key, utf8Encode('room a'), utf8Encode('room-a'));
    expect(() => open(key, sealed, utf8Encode('room-b'))).toThrow(CryptoError);
  });

  it('rejects short ciphertext and malformed keys', () => {
    const key = generateKey();
    expect(() => open(key, new Uint8Array(10))).toThrow(CryptoError);
    expect(() => seal(new Uint8Array(8), utf8Encode('x'))).toThrow(/key must be 32 bytes/);
  });

  it('produces a distinct nonce per seal', () => {
    const key = generateKey();
    const a = seal(key, utf8Encode('same'));
    const b = seal(key, utf8Encode('same'));
    expect(Array.from(a.slice(0, 24))).not.toEqual(Array.from(b.slice(0, 24)));
  });
});

describe('passphrase key derivation', () => {
  it('derives the same key for the same passphrase and salt', async () => {
    const salt = newSalt();
    const params = { ...DEFAULT_KDF, salt, memoryKib: 4096, iterations: 1 };
    const a = await deriveKey('correct horse battery staple', params);
    const b = await deriveKey('correct horse battery staple', params);
    expect(Array.from(a)).toEqual(Array.from(b));
    const c = await deriveKey('wrong horse', params);
    expect(Array.from(c)).not.toEqual(Array.from(a));
  });

  it('round-trips kdf parameters', () => {
    const params = { ...DEFAULT_KDF, salt: newSalt() };
    const text = encodeKdfParams(params);
    const decoded = decodeKdfParams(text);
    expect(decoded.memoryKib).toBe(params.memoryKib);
    expect(decoded.iterations).toBe(params.iterations);
    expect(Array.from(decoded.salt)).toEqual(Array.from(params.salt));
  });
});

describe('share links', () => {
  it('carries the key in the URL fragment only', () => {
    const key = generateKey();
    const url = buildShareUrl('https://pad.example', 'room 1', key);
    expect(url).toContain('#k=');
    expect(url.startsWith('https://pad.example/r/room%201#')).toBe(true);
    const parts = parseShareUrl(url);
    expect(parts.room).toBe('room 1');
    expect(Array.from(parts.key ?? new Uint8Array())).toEqual(Array.from(key));
  });

  it('distinguishes passphrase rooms from key rooms', () => {
    const url = buildPassphraseUrl('https://pad.example', 'secret-room');
    const parts = parseShareUrl(url);
    expect(parts.key).toBeNull();
    expect(parts.kdf).not.toBeNull();
    expect(parts.room).toBe('secret-room');
  });

  it('round-trips key fragments', () => {
    const key = generateKey();
    expect(Array.from(keyFromFragment(keyToFragment(key)))).toEqual(Array.from(key));
  });
});

describe('ciphertext opacity', () => {
  it('never exposes plaintext in the sealed frame', () => {
    const doc = new Doc(newAgent());
    doc.insertAt(0, 'the quick brown fox jumps over the lazy dog');
    doc.setMeta('meta:title', 'quarterly plan');
    const key = generateKey();
    const sealed = seal(key, encodeOps(doc.ops));
    const asText = new TextDecoder('utf-8', { fatal: false }).decode(sealed);
    expect(asText.includes('quick brown fox')).toBe(false);
    expect(asText.includes('quarterly')).toBe(false);
    const opened = decodeOps(open(key, sealed));
    expect(opened.length).toBe(doc.ops.length);
  });
});
