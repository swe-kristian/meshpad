/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { equalBytes, randomBytes } from '../util/bytes.js';

export const KEY_BYTES = 32;
export const NONCE_BYTES = 24;
export const TAG_BYTES = 16;

export type Key = Uint8Array;

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoError';
  }
}

export function generateKey(): Key {
  return randomBytes(KEY_BYTES);
}

/**
 * Wire format is nonce || ciphertext || tag. A fresh random nonce per seal is
 * safe for XChaCha20 because a 192-bit nonce has no birthday constraint at
 * realistic document volumes.
 */
export function seal(key: Key, plaintext: Uint8Array, aad: Uint8Array = new Uint8Array(0)): Uint8Array {
  assertKey(key);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = xchacha20poly1305(key, nonce, aad);
  const sealed = cipher.encrypt(plaintext);
  const out = new Uint8Array(NONCE_BYTES + sealed.length);
  out.set(nonce, 0);
  out.set(sealed, NONCE_BYTES);
  return out;
}

export function open(key: Key, sealed: Uint8Array, aad: Uint8Array = new Uint8Array(0)): Uint8Array {
  assertKey(key);
  if (sealed.length < NONCE_BYTES + TAG_BYTES) {
    throw new CryptoError('ciphertext too short');
  }
  const nonce = sealed.slice(0, NONCE_BYTES);
  const body = sealed.slice(NONCE_BYTES);
  const cipher = xchacha20poly1305(key, nonce, aad);
  try {
    return cipher.decrypt(body);
  } catch {
    throw new CryptoError('authentication failed: wrong key or tampered ciphertext');
  }
}

export function sealString(key: Key, text: string, aad?: Uint8Array): Uint8Array {
  return seal(key, new TextEncoder().encode(text), aad);
}

export function openString(key: Key, sealed: Uint8Array, aad?: Uint8Array): string {
  return new TextDecoder().decode(open(key, sealed, aad));
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return equalBytes(a, b);
}

function assertKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) {
    throw new CryptoError(`key must be ${KEY_BYTES} bytes, got ${key.length}`);
  }
}
