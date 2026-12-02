/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Doc, docFromSnapshot, newAgent } from '../src/crdt/doc.js';
import { decodeOps, encodeOps } from '../src/crdt/codec.js';
import { BOLD } from '../src/crdt/text.js';

function build(count: number): Doc {
  const doc = new Doc(newAgent());
  const chunk = 'the quick brown fox jumps over the lazy dog ';
  let position = 0;
  let i = 0;
  while (doc.ops.length < count) {
    doc.insertAt(position, chunk);
    position += chunk.length;
    i++;
    if (i % 200 === 0) {
      doc.deleteRange(position - 10, position - 2);
      position -= 8;
    }
    if (i % 400 === 0) doc.formatRange(Math.max(0, position - 60), position, BOLD);
  }
  return doc;
}

function time(label: string, fn: () => void): number {
  const start = process.hrtime.bigint();
  fn();
  const end = process.hrtime.bigint();
  const ms = Number(end - start) / 1e6;
  console.log(`${label}: ${ms.toFixed(1)} ms`);
  return ms;
}

function report(name: string, count: number, ms: number): void {
  console.log(`${name}: ${count} ops in ${ms.toFixed(1)} ms = ${(count / (ms / 1000)).toFixed(0)} ops/s`);
}

const sizes = [10_000, 100_000];
console.log(`node ${process.version}, ${process.arch}, gc ${global.gc === undefined ? 'off' : 'on'}`);

for (const size of sizes) {
  const source = build(size);
  const ops = source.snapshot();
  console.log(`ops ${ops.length}, chars ${source.text().length}`);

  const mergeMs = time(`merge ${size} (fresh replica)`, () => {
    docFromSnapshot(ops, newAgent());
  });
  report(`merge throughput ${size}`, ops.length, mergeMs);

  const applyMs = time(`apply ${size} into non-empty replica`, () => {
    const target = new Doc(newAgent());
    target.insertAt(0, 'existing content');
    target.applyAll(ops);
  });
  report(`apply throughput ${size}`, ops.length, applyMs);

  let encoded = new Uint8Array(0);
  const encodeMs = time(`encode ${size}`, () => {
    encoded = encodeOps(ops);
  });
  console.log(`encoded bytes ${encoded.length} (${(encoded.length / ops.length).toFixed(1)} B/op)`);
  report(`encode throughput ${size}`, ops.length, encodeMs);
  const decodeMs = time(`decode ${size}`, () => {
    decodeOps(encoded);
  });
  report(`decode throughput ${size}`, ops.length, decodeMs);

  const renderMs = time(`render ${size}`, () => {
    source.render();
  });
  void renderMs;
}
