/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { argon2id } from '@noble/hashes/argon2';
import { randomBytes } from '../util/bytes.js';
import { KEY_BYTES, type Key } from './secretbox.js';

export interface KdfParams {
  memoryKib: number;
  iterations: number;
  parallelism: number;
  salt: Uint8Array;
}

export const DEFAULT_KDF: Omit<KdfParams, 'salt'> = {
  memoryKib: 65536,
  iterations: 3,
  parallelism: 1,
};

export function newSalt(): Uint8Array {
  return randomBytes(16);
}

export async function deriveKey(passphrase: string, params: KdfParams): Promise<Key> {
  const password = new TextEncoder().encode(passphrase);
  const out = argon2id(password, params.salt, {
    m: params.memoryKib,
    t: params.iterations,
    p: params.parallelism,
    dkLen: KEY_BYTES,
  });
  return out;
}

export function encodeKdfParams(params: KdfParams): string {
  const b64 = (bytes: Uint8Array): string => {
    let out = '';
    for (const b of bytes) out += b.toString(16).padStart(2, '0');
    return out;
  };
  return [params.memoryKib, params.iterations, params.parallelism, b64(params.salt)].join('.');
}

export function decodeKdfParams(text: string): KdfParams {
  const parts = text.split('.');
  if (parts.length !== 4) throw new Error('malformed kdf parameters');
  const [memory, iterations, parallelism, saltHex] = parts as [string, string, string, string];
  const salt = new Uint8Array(saltHex.length / 2);
  for (let i = 0; i < salt.length; i++) {
    salt[i] = parseInt(saltHex.slice(i * 2, i * 2 + 2), 16);
  }
  return {
    memoryKib: Number(memory),
    iterations: Number(iterations),
    parallelism: Number(parallelism),
    salt,
  };
}
