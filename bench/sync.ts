/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Session } from '../src/sync/session.js';
import { MemoryTransport } from '../src/sync/transport.js';
import { MemoryLogStore, OpLog } from '../src/sync/log.js';
import { generateKey, open, seal } from '../src/crypto/secretbox.js';
import { newAgent } from '../src/crdt/doc.js';
import { decodeOps, encodeOps } from '../src/crdt/codec.js';

function percentile(samples: number[], p: number): number {
  const sorted = samples.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

function summary(label: string, samples: number[]): void {
  console.log(
    `${label}: p50 ${percentile(samples, 0.5).toFixed(3)} ms, p95 ${percentile(samples, 0.95).toFixed(3)} ms, p99 ${percentile(samples, 0.99).toFixed(3)} ms, n=${samples.length}`,
  );
}

function buildPair(queued: boolean): { a: Session; b: Session } {
  const key = generateKey();
  const [ta, tb] = MemoryTransport.pair();
  ta.queued = queued;
  tb.queued = queued;
  const a = new Session({
    room: 'bench',
    agent: newAgent(),
    key,
    send: (bytes) => ta.send(bytes),
    log: new OpLog(new MemoryLogStore(), 'bench'),
  });
  const b = new Session({
    room: 'bench',
    agent: newAgent(),
    key,
    send: (bytes) => tb.send(bytes),
    log: new OpLog(new MemoryLogStore(), 'bench'),
  });
  ta.onMessage((bytes) => a.receive(bytes));
  tb.onMessage((bytes) => b.receive(bytes));
  return { a, b };
}

function syncLatency(iterations: number): void {
  const { a, b } = buildPair(false);
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = process.hrtime.bigint();
    a.insertAt(a.doc.text().length, 'x');
    const end = process.hrtime.bigint();
    if (b.doc.text().length !== i + 1) throw new Error('remote replica did not apply the edit');
    samples.push(Number(end - start) / 1e6);
  }
  summary(`sync latency, 1 edit, 43-op frame pipeline (${iterations} edits)`, samples);
}

function batchLatency(iterations: number, batchSize: number): void {
  const { a, b } = buildPair(false);
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = process.hrtime.bigint();
    a.insertAt(a.doc.text().length, 'x'.repeat(batchSize));
    const end = process.hrtime.bigint();
    if (b.doc.text().length !== (i + 1) * batchSize) throw new Error('remote replica did not apply the batch');
    samples.push(Number(end - start) / 1e6);
  }
  summary(`sync latency, ${batchSize}-char batch (${iterations} batches)`, samples);
}

async function queuedLatency(iterations: number): Promise<void> {
  const { a, b } = buildPair(true);
  const target = b.doc.ops.length + iterations;
  const start = Date.now();
  for (let i = 0; i < iterations; i++) a.insertAt(a.doc.text().length, 'x');
  while (b.doc.ops.length < target) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const elapsed = Date.now() - start;
  console.log(`queued transport, ${iterations} edits: total ${elapsed} ms, ${(elapsed / iterations).toFixed(3)} ms per delivered edit`);
}

function cryptoBench(iterations: number): void {
  const key = generateKey();
  const doc = new Session({ room: 'bench', agent: newAgent(), key, send: () => undefined });
  doc.insertAt(0, 'the quick brown fox jumps over the lazy dog');
  const ops = doc.doc.ops;
  const frame = encodeOps(ops);
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = process.hrtime.bigint();
    const sealed = seal(key, frame);
    const opened = open(key, sealed);
    decodeOps(opened);
    const end = process.hrtime.bigint();
    samples.push(Number(end - start) / 1e6);
  }
  summary(`seal+open+decode, ${ops.length}-op frame (${iterations} iterations)`, samples);
}

console.log(`node ${process.version}, ${process.arch}`);
syncLatency(2000);
batchLatency(500, 200);
await queuedLatency(2000);
cryptoBench(2000);
