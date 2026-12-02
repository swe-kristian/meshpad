// Copyright (c) 2026 Kristian Raymund A. Espedido
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { Doc, docFromSnapshot, newAgent, type Op } from '../src/crdt/doc.js';
import { BOLD, ITALIC } from '../src/crdt/text.js';
import { decodeOps, encodeOps } from '../src/crdt/codec.js';
import { CodecError, FrameType, decodeFrame, encodeFrame } from '../src/crdt/frame.js';
import { LwwMap } from '../src/crdt/lww.js';
import { idKey } from '../src/crdt/ids.js';
import { randomBytes } from '../src/util/bytes.js';

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomEdit(doc: Doc, rand: () => number): Op[] {
  const length = doc.text().length;
  const roll = rand();
  if (roll < 0.55 || length === 0) {
    const at = Math.floor(rand() * (length + 1));
    const chars = Array.from({ length: 1 + Math.floor(rand() * 4) }, () =>
      String.fromCharCode(97 + Math.floor(rand() * 26)),
    ).join('');
    return doc.insertAt(at, chars);
  }
  if (roll < 0.9) {
    const from = Math.floor(rand() * length);
    const to = Math.min(length, from + 1 + Math.floor(rand() * 3));
    const op = doc.deleteRange(from, to);
    return op === null ? [] : [op];
  }
  const from = Math.floor(rand() * length);
  const to = Math.min(length, from + 1 + Math.floor(rand() * 5));
  const op = doc.formatRange(from, to, BOLD);
  return op === null ? [] : [op];
}

describe('text CRDT', () => {
  it('inserts, deletes and renders', () => {
    const doc = new Doc(newAgent());
    doc.insertAt(0, 'hello world');
    expect(doc.text()).toBe('hello world');
    doc.deleteRange(0, 6);
    expect(doc.text()).toBe('world');
    doc.insertAt(0, 'brave new ');
    expect(doc.text()).toBe('brave new world');
  });

  it('keeps concurrent inserts at the same origin separate', () => {
    const a = new Doc(newAgent());
    const b = new Doc(newAgent());
    a.insertAt(0, 'A');
    b.merge(a);
    const aOps = a.insertAt(1, 'X');
    const bOps = b.insertAt(1, 'Y');
    a.merge(b);
    b.merge(a);
    expect(a.text()).toBe(b.text());
    expect(aOps.length + bOps.length).toBe(2);
    expect(a.text()).toContain('X');
    expect(a.text()).toContain('Y');
  });

  it('applies the same op twice without duplicating it', () => {
    const doc = new Doc(newAgent());
    const ops = doc.insertAt(0, 'dup');
    const before = doc.text();
    expect(doc.applyAll(ops)).toBe(0);
    expect(doc.text()).toBe(before);
    expect(doc.ops.length).toBe(ops.length);
  });

  it('converges when concurrent edits arrive in any order', () => {
    const rand = seeded(20261201);
    for (let round = 0; round < 20; round++) {
      const base = new Doc(newAgent());
      base.insertAt(0, 'shared text for convergence');
      const a = new Doc(newAgent());
      const b = new Doc(newAgent());
      a.merge(base);
      b.merge(base);
      for (let i = 0; i < 12; i++) randomEdit(a, rand);
      for (let i = 0; i < 12; i++) randomEdit(b, rand);
      const merged = [...a.ops, ...b.ops];
      const first = docFromSnapshot(merged, newAgent());
      const shuffled = merged.slice();
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const left = shuffled[i];
        const right = shuffled[j];
        if (left !== undefined && right !== undefined) {
          shuffled[i] = right;
          shuffled[j] = left;
        }
      }
      const second = docFromSnapshot(shuffled, newAgent());
      expect(second.text()).toBe(first.text());
      expect(second.render().runs).toEqual(first.render().runs);
      expect(second.stats().atoms).toBe(first.stats().atoms);
      expect(second.pendingOps().length).toBe(0);
    }
  });

  it('resolves formatting by last op id', () => {
    const a = new Doc(newAgent());
    a.insertAt(0, 'bold');
    a.formatRange(0, 4, BOLD);
    expect(a.render().runs.map((run) => run.format)).toEqual([BOLD]);
    a.formatRange(0, 4, 0, BOLD);
    expect(a.render().runs.map((run) => run.format)).toEqual([0]);
    const b = new Doc(newAgent());
    b.merge(a);
    b.formatRange(0, 4, ITALIC);
    a.merge(b);
    const merged = new Doc(newAgent());
    merged.applyAll([...a.ops.slice().reverse()]);
    expect(merged.render().runs).toEqual(a.render().runs);
    expect(b.render().runs).toEqual(a.render().runs);
    a.formatRange(0, 2, BOLD);
    expect(a.render().runs.map((run) => run.format)).toEqual([ITALIC | BOLD, ITALIC]);
  });

  it('formats text inserted inside an existing span', () => {
    const doc = new Doc(newAgent());
    doc.insertAt(0, 'abcdef');
    doc.formatRange(0, 6, BOLD);
    doc.insertAt(3, 'XY');
    const runs = doc.render().runs;
    expect(runs.every((run) => run.format === BOLD)).toBe(true);
    expect(doc.text()).toBe('abcXYdef');
  });

  it('collects stable tombstones but keeps live descendants anchored', () => {
    const doc = new Doc(newAgent());
    doc.insertAt(0, 'abcdef');
    doc.deleteRange(0, 6);
    const report = doc.gc();
    expect(report.removed).toBe(6);
    expect(doc.text()).toBe('');
    expect(doc.stats().atoms).toBe(0);

    const keep = new Doc(newAgent());
    keep.insertAt(0, 'abc');
    keep.deleteRange(1, 2);
    keep.insertAt(2, 'Z');
    const kept = keep.gc();
    expect(kept.removed).toBe(0);
    expect(keep.text()).toBe('acZ');

    const partial = new Doc(newAgent());
    partial.insertAt(0, 'abc');
    partial.deleteRange(2, 3);
    partial.gc();
    expect(partial.text()).toBe('ab');
    expect(partial.stats().tombstones).toBe(0);
  });

  it('holds remote ops whose cause has not arrived yet', () => {
    const source = new Doc(newAgent());
    const first = source.insertAt(0, 'a');
    const second = source.insertAt(1, 'b');
    const late = new Doc(newAgent());
    expect(late.apply(second[0] as Op)).toBe(false);
    expect(late.pendingOps().length).toBe(1);
    late.apply(first[0] as Op);
    expect(late.text()).toBe('ab');
    expect(late.pendingOps().length).toBe(0);
  });

  it('round-trips ops through the binary codec', () => {
    const doc = new Doc(newAgent());
    doc.insertAt(0, 'codec round trip');
    doc.deleteRange(0, 6);
    doc.formatRange(0, 5, ITALIC);
    doc.setMeta('meta:title', 'draft');
    const encoded = encodeOps(doc.ops);
    const decoded = decodeOps(encoded);
    expect(decoded).toEqual(doc.ops);
    const copy = new Doc(newAgent());
    copy.applyAll(decoded);
    expect(copy.text()).toBe(doc.text());
    expect(copy.meta.get('meta:title')).toBe('draft');
  });

  it('rejects corrupted frames', () => {
    const doc = new Doc(newAgent());
    doc.insertAt(0, 'integrity');
    const frame = encodeFrame(FrameType.Ops, encodeOps(doc.ops));
    const broken = frame.slice();
    broken[10] = (broken[10] ?? 0) ^ 0xff;
    expect(() => decodeFrame(broken)).toThrow(CodecError);
    const truncated = frame.slice(0, frame.length - 3);
    expect(() => decodeFrame(truncated)).toThrow(CodecError);
  });

  it('encodes unicode text without splitting characters', () => {
    const doc = new Doc(newAgent());
    doc.insertAt(0, 'héllo 中文');
    const decoded = decodeOps(encodeOps(doc.ops));
    const copy = docFromSnapshot(decoded, newAgent());
    expect(copy.text()).toBe('héllo 中文');
  });

  it('compares op ids deterministically', () => {
    const doc = new Doc(newAgent());
    const ops = doc.insertAt(0, 'ab');
    expect(idKey(ops[0].id)).not.toBe(idKey(ops[1].id));
  });

  it('keeps LWW metadata independent per agent', () => {
    const map = new LwwMap();
    const a = { agent: 'a', seq: 1 };
    const b = { agent: 'b', seq: 1 };
    expect(map.set('presence:a', { cursor: 1 }, a)).toBe(true);
    expect(map.set('presence:a', { cursor: 2 }, a)).toBe(false);
    expect(map.set('presence:b', { cursor: 9 }, b)).toBe(true);
    expect(map.get('presence:a')).toEqual({ cursor: 1 });
    expect(map.get('presence:b')).toEqual({ cursor: 9 });
    expect(map.keysWithPrefix('presence:').length).toBe(2);
  });

  it('generates distinct agents', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(newAgent());
    expect(seen.size).toBe(50);
    expect(randomBytes(16).length).toBe(16);
  });
});
