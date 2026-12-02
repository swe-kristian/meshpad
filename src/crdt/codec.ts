/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ByteReader, ByteWriter, CodecError, FrameType, decodeFrame, encodeFrame } from './frame.js';
import type { Op } from './doc.js';
import { NULL_ID, type AgentId, type OpId } from './ids.js';
import type { VectorClock } from './clock.js';
import type { JsonValue } from './lww.js';
import type { PresenceEntry } from './doc.js';

const MAX_STRING = 1 << 20;

class AgentTable {
  private readonly indices = new Map<string, number>();
  readonly agents: AgentId[] = [];

  intern(agent: AgentId): number {
    const found = this.indices.get(agent);
    if (found !== undefined) return found;
    const index = this.agents.length;
    this.agents.push(agent);
    this.indices.set(agent, index);
    return index;
  }

  resolve(index: number): AgentId {
    if (index < 0 || index >= this.agents.length) {
      throw new CodecError(`agent index ${index} out of range`);
    }
    return this.agents[index] as AgentId;
  }
}

function writeId(writer: ByteWriter, id: OpId, table: AgentTable): void {
  writer.uint(table.intern(id.agent));
  writer.uint(id.seq);
}

function readId(reader: ByteReader, table: AgentTable): OpId {
  const agent = table.resolve(reader.uint());
  const seq = reader.uint();
  if (agent === '' && seq === 0) return NULL_ID;
  return { agent, seq };
}

function writeClock(writer: ByteWriter, clock: VectorClock, table: AgentTable): void {
  const keys = Object.keys(clock);
  writer.uint(keys.length);
  for (const key of keys) {
    writer.uint(table.intern(key));
    writer.uint(clock[key] ?? 0);
  }
}

function readClock(reader: ByteReader, table: AgentTable): VectorClock {
  const count = reader.uint();
  const out: VectorClock = {};
  for (let i = 0; i < count; i++) {
    const agent = table.resolve(reader.uint());
    out[agent] = reader.uint();
  }
  return out;
}

function writeOptionalId(writer: ByteWriter, id: OpId | null, table: AgentTable): void {
  if (id === null) {
    writer.byte(0);
    return;
  }
  writer.byte(1);
  writeId(writer, id, table);
}

function readOptionalId(reader: ByteReader, table: AgentTable): OpId | null {
  if (reader.byte() === 0) return null;
  return readId(reader, table);
}

function checkedString(reader: ByteReader): string {
  const length = reader.uint();
  if (length > MAX_STRING) {
    throw new CodecError(`string length ${length} exceeds limit`);
  }
  return new TextDecoder().decode(reader.bytes(length));
}

export function encodeOps(ops: Op[]): Uint8Array {
  const table = new AgentTable();
  for (const op of ops) {
    table.intern(op.id.agent);
    if (op.t === 'i') {
      if (op.origin !== null) table.intern(op.origin.agent);
    } else if (op.t === 'd') {
      for (const target of op.targets) table.intern(target.agent);
      for (const agent of Object.keys(op.vc)) table.intern(agent);
    } else if (op.t === 'f') {
      table.intern(op.from.agent);
      table.intern(op.to.agent);
      for (const agent of Object.keys(op.vc)) table.intern(agent);
    }
  }
  const writer = new ByteWriter();
  writer.uint(table.agents.length);
  for (const agent of table.agents) writer.string(agent);
  writer.uint(ops.length);
  for (const op of ops) {
    writer.byte(op.t.charCodeAt(0));
    writeId(writer, op.id, table);
    switch (op.t) {
      case 'i':
        writeOptionalId(writer, op.origin, table);
        writer.string(op.ch);
        break;
      case 'd':
        writer.uint(op.targets.length);
        for (const target of op.targets) writeId(writer, target, table);
        writeClock(writer, op.vc, table);
        break;
      case 'f':
        writeId(writer, op.from, table);
        writeId(writer, op.to, table);
        writer.uint(op.set);
        writer.uint(op.clear);
        writeClock(writer, op.vc, table);
        break;
      case 'm':
        writer.string(op.key);
        writer.string(JSON.stringify(op.value));
        break;
      default:
        throw new CodecError('unknown op type');
    }
  }
  return writer.finish();
}

export function decodeOps(data: Uint8Array): Op[] {
  const reader = new ByteReader(data);
  const table = new AgentTable();
  const agentCount = reader.uint();
  if (agentCount > 65536) throw new CodecError('too many agents');
  for (let i = 0; i < agentCount; i++) {
    table.intern(checkedString(reader));
  }
  const count = reader.uint();
  if (count > 5_000_000) throw new CodecError('too many ops in frame');
  const ops: Op[] = [];
  for (let i = 0; i < count; i++) {
    const kind = reader.byte();
    const id = readId(reader, table);
    if (kind === 'i'.charCodeAt(0)) {
      const origin = readOptionalId(reader, table);
      const ch = checkedString(reader);
      ops.push({ t: 'i', id, origin, ch });
    } else if (kind === 'd'.charCodeAt(0)) {
      const targetCount = reader.uint();
      if (targetCount > 1_000_000) throw new CodecError('too many delete targets');
      const targets: OpId[] = [];
      for (let t = 0; t < targetCount; t++) targets.push(readId(reader, table));
      const vc = readClock(reader, table);
      ops.push({ t: 'd', id, targets, vc });
    } else if (kind === 'f'.charCodeAt(0)) {
      const from = readId(reader, table);
      const to = readId(reader, table);
      const set = reader.uint();
      const clear = reader.uint();
      const vc = readClock(reader, table);
      ops.push({ t: 'f', id, from, to, set, clear, vc });
    } else if (kind === 'm'.charCodeAt(0)) {
      const key = checkedString(reader);
      const raw = checkedString(reader);
      ops.push({ t: 'm', id, key, value: JSON.parse(raw) as JsonValue });
    } else {
      throw new CodecError(`unknown op kind ${kind}`);
    }
  }
  return ops;
}

export function encodeOpsFrame(ops: Op[]): Uint8Array {
  return encodeFrame(FrameType.Ops, encodeOps(ops));
}

export function decodeOpsFrame(data: Uint8Array): Op[] {
  const frame = decodeFrame(data);
  if (frame.type !== FrameType.Ops && frame.type !== FrameType.Snapshot) {
    throw new CodecError(`expected ops frame, got type ${frame.type}`);
  }
  return decodeOps(frame.payload);
}

export function encodeSnapshot(ops: Op[]): Uint8Array {
  return encodeFrame(FrameType.Snapshot, encodeOps(ops));
}

export function encodePresence(entries: PresenceEntry[]): Uint8Array {
  const writer = new ByteWriter();
  writer.uint(entries.length);
  for (const entry of entries) {
    writer.string(entry.agent);
    writer.string(entry.name);
    writer.string(entry.color);
    writer.uint(entry.cursor);
    writer.uint(entry.anchor);
    writer.uint(entry.ts);
  }
  return encodeFrame(FrameType.Presence, writer.finish());
}

export function decodePresence(data: Uint8Array): PresenceEntry[] {
  const frame = decodeFrame(data);
  if (frame.type !== FrameType.Presence) {
    throw new CodecError(`expected presence frame, got type ${frame.type}`);
  }
  const reader = new ByteReader(frame.payload);
  const count = reader.uint();
  const out: PresenceEntry[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      agent: checkedString(reader),
      name: checkedString(reader),
      color: checkedString(reader),
      cursor: reader.uint(),
      anchor: reader.uint(),
      ts: reader.uint(),
    });
  }
  return out;
}

export { FrameType, decodeFrame, encodeFrame };
