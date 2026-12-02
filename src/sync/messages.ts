/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */


import { toBase64Url, fromBase64Url } from '../util/bytes.js';

export type Signal =
  | { t: 'join'; room: string; peer: string; name: string; cursor: number }
  | { t: 'welcome'; room: string; peer: string; peers: Array<{ peer: string; name: string }>; log: LogEntry[]; seq: number }
  | { t: 'peer-joined'; peer: string; name: string }
  | { t: 'peer-left'; peer: string }
  | { t: 'offer'; from: string; to: string; sdp: string }
  | { t: 'answer'; from: string; to: string; sdp: string }
  | { t: 'ice'; from: string; to: string; candidate: string }
  | { t: 'ops'; room: string; from: string; seq: number; data: string }
  | { t: 'ops-batch'; room: string; items: LogEntry[] }
  | { t: 'relay'; from: string; to: string; data: string }
  | { t: 'presence'; from: string; data: string }
  | { t: 'snapshot'; room: string; from: string; seq: number; data: string }
  | { t: 'ping' }
  | { t: 'pong' }
  | { t: 'error'; message: string };

export interface LogEntry {
  seq: number;
  from: string;
  data: string;
}

export function encodeSignal(signal: Signal): string {
  return JSON.stringify(signal);
}

export function decodeSignal(text: string): Signal {
  const parsed = JSON.parse(text) as Signal;
  if (typeof parsed !== 'object' || parsed === null || typeof (parsed as { t?: unknown }).t !== 'string') {
    throw new Error('malformed signal');
  }
  return parsed;
}

export function toWire(bytes: Uint8Array): string {
  return toBase64Url(bytes);
}

export function fromWire(text: string): Uint8Array {
  return fromBase64Url(text);
}

