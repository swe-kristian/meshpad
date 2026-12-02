/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { crc32 } from '../util/bytes.js';

export const PROTOCOL_VERSION = 1;

export const MAGIC = 0x4d504431;

export enum FrameType {
  Ops = 1,
  Snapshot = 2,
  Presence = 3,
  Ack = 4,
  Join = 5,
  Leave = 6,
  Signal = 7,
  Relay = 8,
}

export interface Frame {
  version: number;
  type: FrameType;
  flags: number;
  payload: Uint8Array;
  checksum: number;
}

export class CodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CodecError';
  }
}

export class ByteWriter {
  private buffer = new Uint8Array(1024);
  length = 0;

  private ensure(extra: number): void {
    if (this.length + extra <= this.buffer.length) return;
    let size = this.buffer.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  byte(value: number): this {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xff;
    return this;
  }

  bytes(value: Uint8Array): this {
    this.ensure(value.length);
    this.buffer.set(value, this.length);
    this.length += value.length;
    return this;
  }

  uint(value: number): this {
    this.ensure(5);
    let rest = value >>> 0;
    while (rest >= 0x80) {
      this.buffer[this.length++] = (rest & 0x7f) | 0x80;
      rest >>>= 7;
    }
    this.buffer[this.length++] = rest;
    return this;
  }

  int(value: number): this {
    const zigzag = value < 0 ? -value * 2 + 1 : value * 2;
    return this.uint(zigzag);
  }

  string(value: string): this {
    const encoded = new TextEncoder().encode(value);
    this.uint(encoded.length);
    return this.bytes(encoded);
  }

  bool(value: boolean): this {
    return this.byte(value ? 1 : 0);
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

export class ByteReader {
  offset = 0;

  constructor(private readonly data: Uint8Array) {}

  get remaining(): number {
    return this.data.length - this.offset;
  }

  private need(count: number): void {
    if (this.offset + count > this.data.length) {
      throw new CodecError(`truncated frame: need ${count} bytes at offset ${this.offset}`);
    }
  }

  byte(): number {
    this.need(1);
    return this.data[this.offset++];
  }

  bytes(count: number): Uint8Array {
    this.need(count);
    const out = this.data.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }

  uint(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const value = this.byte();
      result += (value & 0x7f) * Math.pow(2, shift);
      if ((value & 0x80) === 0) break;
      shift += 7;
      if (shift > 35) throw new CodecError('varint too long');
    }
    return result;
  }

  int(): number {
    const zigzag = this.uint();
    return zigzag % 2 === 1 ? -(zigzag - 1) / 2 : zigzag / 2;
  }

  string(): string {
    const length = this.uint();
    return new TextDecoder().decode(this.bytes(length));
  }

  bool(): boolean {
    return this.byte() !== 0;
  }
}

export function encodeFrame(type: FrameType, payload: Uint8Array, flags = 0): Uint8Array {
  const head = new ByteWriter();
  head.uint(MAGIC);
  head.byte(PROTOCOL_VERSION);
  head.byte(type);
  head.byte(flags);
  head.uint(payload.length);
  const body = head.finish();
  const checksum = crc32(concat(body, payload));
  const writer = new ByteWriter();
  writer.bytes(body);
  writer.bytes(payload);
  writer.uint(checksum);
  return writer.finish();
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export function decodeFrame(data: Uint8Array): Frame {
  const reader = new ByteReader(data);
  const magic = reader.uint();
  if (magic !== MAGIC) {
    throw new CodecError('bad frame magic');
  }
  const version = reader.byte();
  if (version !== PROTOCOL_VERSION) {
    throw new CodecError(`unsupported frame version ${version}`);
  }
  const type = reader.byte() as FrameType;
  const flags = reader.byte();
  const length = reader.uint();
  const payloadStart = reader.offset;
  const payload = reader.bytes(length);
  const checksum = reader.uint();
  const body = data.slice(0, payloadStart + length);
  if (crc32(body) !== checksum) {
    throw new CodecError('frame checksum mismatch');
  }
  return { version, type, flags, payload, checksum };
}

export function encodeFrames(frames: Uint8Array[]): Uint8Array {
  const writer = new ByteWriter();
  writer.uint(frames.length);
  for (const frame of frames) {
    writer.uint(frame.length);
    writer.bytes(frame);
  }
  return writer.finish();
}

export function decodeFrames(data: Uint8Array): Uint8Array[] {
  const reader = new ByteReader(data);
  const count = reader.uint();
  const out: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const length = reader.uint();
    out.push(reader.bytes(length));
  }
  return out;
}
