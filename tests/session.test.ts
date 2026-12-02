// Copyright (c) 2026 Kristian Raymund A. Espedido
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { Session } from '../src/sync/session.js';
import { MemoryTransport } from '../src/sync/transport.js';
import { MemoryKv } from '../src/sync/kv.js';
import { History } from '../src/sync/history.js';
import { MemoryLogStore, OpLog } from '../src/sync/log.js';
import { diffText, diffStats } from '../src/sync/diff.js';
import { generateKey } from '../src/crypto/secretbox.js';
import { newAgent } from '../src/crdt/doc.js';
import { BOLD } from '../src/crdt/text.js';

function pair(room = 'room-a'): { a: Session; b: Session; transportA: MemoryTransport; transportB: MemoryTransport } {
  const key = generateKey();
  const [transportA, transportB] = MemoryTransport.pair();
  const logA = new OpLog(new MemoryLogStore(), room);
  const logB = new OpLog(new MemoryLogStore(), room);
  const a = new Session({
    room,
    agent: newAgent(),
    key,
    send: (bytes) => transportA.send(bytes),
    log: logA,
    history: new History(new MemoryKv(), room, key),
  });
  const b = new Session({
    room,
    agent: newAgent(),
    key,
    send: (bytes) => transportB.send(bytes),
    log: logB,
    history: new History(new MemoryKv(), room, key),
  });
  transportB.onMessage((bytes) => b.receive(bytes));
  transportA.onMessage((bytes) => a.receive(bytes));
  return { a, b, transportA, transportB };
}

describe('session sync', () => {
  it('converges two sessions over an in-process transport', () => {
    const { a, b } = pair();
    a.insertAt(0, 'hello ');
    b.insertAt(0, 'world');
    a.insertAt(6, 'brave ');
    expect(a.doc.text()).toBe(b.doc.text());
    expect(a.doc.text()).toContain('hello brave ');
    expect(a.doc.text()).toContain('world');
    expect(a.stats().received).toBeGreaterThan(0);
  });

  it('round-trips formatting and metadata between sessions', () => {
    const { a, b } = pair();
    a.insertAt(0, 'formatted');
    a.formatRange(0, 9, BOLD);
    a.setMeta('meta:title', 'spec draft');
    expect(b.doc.render().runs.every((run) => run.format === BOLD)).toBe(true);
    expect(b.doc.meta.get('meta:title')).toBe('spec draft');
  });

  it('syncs presence cursors as metadata', () => {
    const { a, b } = pair();
    a.updatePresence({ name: 'ada', color: '#c66a3c', cursor: 4, anchor: 4 });
    const presence = b.doc.presence(Date.now());
    expect(presence.length).toBe(1);
    expect(presence[0]?.name).toBe('ada');
    expect(presence[0]?.cursor).toBe(4);
  });
});

describe('offline editing', () => {
  it('persists ops while offline and replays them on reconnect', async () => {
    const key = generateKey();
    const [transportA, transportB] = MemoryTransport.pair();
    const store = new MemoryLogStore();
    let connected = false;
    const a = new Session({
      room: 'offline-room',
      agent: newAgent(),
      key,
      send: (bytes) => {
        if (!connected) throw new Error('offline');
        transportA.send(bytes);
      },
      log: new OpLog(store, 'offline-room'),
    });
    const b = new Session({
      room: 'offline-room',
      agent: newAgent(),
      key,
      send: (bytes) => transportB.send(bytes),
      log: new OpLog(new MemoryLogStore(), 'offline-room'),
    });
    transportB.onMessage((bytes) => b.receive(bytes));
    transportA.onMessage((bytes) => a.receive(bytes));

    a.insertAt(0, 'offline ');
    a.insertAt(8, 'edits');
    a.deleteRange(0, 8);
    expect(a.online).toBe(false);
    expect(b.doc.text()).toBe('');
    const logged = await store.get('offline-room');
    expect(logged.length).toBeGreaterThan(0);

    const fresh = new Session({
      room: 'offline-room',
      agent: newAgent(),
      key,
      send: () => undefined,
      log: new OpLog(store, 'offline-room'),
    });
    const replayed = await fresh.loadOffline();
    expect(replayed).toBeGreaterThan(0);
    expect(fresh.doc.text()).toBe('edits');

    connected = true;
    a.online = true;
    await a.flushLog();
    expect(b.doc.text()).toBe('edits');
    expect(a.doc.text()).toBe('edits');
  });

  it('replays a persisted log into a fresh replica', async () => {
    const store = new MemoryLogStore();
    const log = new OpLog(store, 'replay');
    const doc = new Session({ room: 'replay', agent: newAgent(), key: generateKey(), send: () => undefined, log });
    doc.insertAt(0, 'persisted text');
    await Promise.resolve();
    const reopened = new OpLog(store, 'replay');
    const ops = await reopened.load();
    expect(ops.length).toBe(doc.doc.ops.length);
  });
});

describe('history', () => {
  it('records encrypted snapshots, restores them, and diffs against current', async () => {
    const key = generateKey();
    const kv = new MemoryKv();
    const history = new History(kv, 'history-room', key);
    const doc = new Session({ room: 'history-room', agent: newAgent(), key, send: () => undefined, history });
    doc.insertAt(0, 'first draft');
    const first = await doc.snapshot('draft 1');
    expect(first).not.toBeNull();
    doc.deleteRange(0, 5);
    doc.insertAt(0, 'second');
    const segments = await history.diffAgainst(first?.id ?? '', doc.doc);
    const stats = diffStats(segments);
    expect(stats.added).toBeGreaterThan(0);
    const restored = await doc.restore(first?.id ?? '');
    expect(restored.text()).toBe('first draft');
    const list = await history.list();
    expect(list.length).toBe(1);
    expect(list[0]?.label).toBe('draft 1');

    const raw = await kv.get(`snap:history-room:${first?.id ?? ''}`);
    expect(raw).not.toBeNull();
    const text = new TextDecoder().decode(raw ?? new Uint8Array());
    expect(text.includes('first draft')).toBe(false);
  });

  it('refuses snapshots sealed with another key', async () => {
    const kv = new MemoryKv();
    const owner = new History(kv, 'locked', generateKey());
    const session = new Session({ room: 'locked', agent: newAgent(), key: generateKey(), send: () => undefined });
    await owner.record(session.doc, 'x');
    const stranger = new History(kv, 'locked', generateKey());
    await expect(stranger.list()).resolves.toHaveLength(0);
  });
});

describe('diff', () => {
  it('produces stable add and delete segments', () => {
    const segments = diffText('the quick fox', 'the very quick cat');
    expect(segments.map((s) => s.type).join(',')).toContain('add');
    const stats = diffStats(segments);
    expect(stats.added).toBeGreaterThan(0);
    expect(stats.removed).toBeGreaterThan(0);
    expect(diffText('same', 'same')).toEqual([{ type: 'same', text: 'same' }]);
  });

  it('falls back to whole-block replacement for large edits', () => {
    const a = 'a'.repeat(5000);
    const b = 'b'.repeat(5000);
    const segments = diffText(a, b);
    expect(segments.length).toBeLessThanOrEqual(2);
    expect(diffStats(segments).added).toBe(5000);
  });
});
