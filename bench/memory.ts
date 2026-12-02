/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Doc, newAgent } from '../src/crdt/doc.js';

function heapUsed(): number {
  global.gc?.();
  return process.memoryUsage().heapUsed;
}

function build(chars: number): Doc {
  const doc = new Doc(newAgent());
  const chunk = 'abcdefghij';
  while (doc.text().length < chars) doc.insertAt(doc.text().length, chunk);
  return doc;
}

console.log(`node ${process.version}, gc ${global.gc === undefined ? 'off (run with --expose-gc)' : 'on'}`);

for (const chars of [1_000, 10_000, 100_000]) {
  const baseline = heapUsed();
  const docs: Doc[] = [];
  const count = chars <= 10_000 ? 20 : 3;
  for (let i = 0; i < count; i++) docs.push(build(chars));
  const after = heapUsed();
  const perDoc = (after - baseline) / count;
  console.log(
    `${chars} chars: ${(perDoc / 1024).toFixed(1)} KiB per document, ${(perDoc / chars).toFixed(1)} bytes per char, ${docs[0]?.ops.length ?? 0} ops`,
  );
  docs.length = 0;
}
