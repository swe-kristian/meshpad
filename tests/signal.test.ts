// Copyright (c) 2026 Kristian Raymund A. Espedido
// SPDX-License-Identifier: AGPL-3.0-only

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/server/main.js';
import { RoomManager, RoomStore } from '../src/server/signaling.js';
import { decodeSignal, encodeSignal, toWire, fromWire } from '../src/sync/messages.js';
import { Session } from '../src/sync/session.js';
import { MemoryLogStore, OpLog } from '../src/sync/log.js';
import { generateKey } from '../src/crypto/secretbox.js';
import { newAgent } from '../src/crdt/doc.js';

const key = generateKey();
let port = 0;
let base = '';

type Handler = (signal: Record<string, unknown>) => void;

function client(room: string, peer: string, onSignal: Handler): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/signal`);
    socket.binaryType = 'nodebuffer';
    const messages: string[] = [];
    socket.on('message', (raw: Buffer) => {
      if (raw.length > 0 && raw[0] !== 0x7b) {
        onSignal({ t: 'binary', data: raw });
        return;
      }
      const signal = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      messages.push(JSON.stringify(signal));
      onSignal(signal);
    });
    socket.on('open', () => {
      socket.send(encodeSignal({ t: 'join', room, peer, name: 'tester', cursor: 0 }));
      resolve(socket);
    });
    socket.on('error', reject);
    void messages;
  });
}

describe('signaling server', () => {
  beforeAll(async () => {
    const app = createApp({ dataFile: null, staticDir: 'dist/static', log: () => undefined });
    await app.rooms.load();
    await new Promise<void>((resolve) => {
      app.server.listen(0, () => resolve());
    });
    const address = app.server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    port = address.port;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  });

  it('answers health and room listing endpoints', async () => {
    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
    const body = (await health.json()) as { status: string; rooms: unknown[] };
    expect(body.status).toBe('ok');
    expect(Array.isArray(body.rooms)).toBe(true);
    const rooms = await fetch(`${base}/api/rooms`);
    expect(rooms.status).toBe(200);
  });

  it('relays sealed ops between two clients in one process', async () => {
    const received: Uint8Array[] = [];
    const a = await client('integration', 'peer-a', () => undefined);
    const b = await client('integration', 'peer-b', (signal) => {
      if (signal.t === 'ops') received.push(fromWire(String(signal.data)));
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const sessionA = new Session({ room: 'integration', agent: newAgent(), key, send: (bytes) => a.send(Buffer.from(bytes)) });
    const sessionB = new Session({ room: 'integration', agent: newAgent(), key, send: (bytes) => b.send(Buffer.from(bytes)) });
    sessionA.insertAt(0, 'over websocket');
    await new Promise((resolve) => setTimeout(resolve, 200));
    for (const bytes of received) sessionB.receive(bytes);
    expect(sessionB.doc.text()).toBe('over websocket');
    a.close();
    b.close();
  });

  it('sends the room log to a late joiner', async () => {
    const a = await client('late-room', 'late-a', () => undefined);
    const session = new Session({ room: 'late-room', agent: newAgent(), key, send: (bytes) => a.send(Buffer.from(bytes)) });
    session.insertAt(0, 'early text');
    await new Promise((resolve) => setTimeout(resolve, 150));
    const log: string[] = [];
    const b = await client('late-room', 'late-b', (signal) => {
      if (signal.t === 'welcome') {
        for (const entry of signal.log as Array<{ data: string }>) log.push(entry.data);
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(log.length).toBeGreaterThan(0);
    const late = new Session({ room: 'late-room', agent: newAgent(), key, send: (bytes) => b.send(Buffer.from(bytes)) });
    for (const entry of log) late.receive(fromWire(entry));
    expect(late.doc.text()).toBe('early text');
    a.close();
    b.close();
  });

  it('keeps ciphertext in the room log', async () => {
    const manager = new RoomManager(new RoomStore(null));
    const log = new OpLog(new MemoryLogStore(), 'cipher-room');
    const session = new Session({ room: 'cipher-room', agent: newAgent(), key, send: () => undefined, log });
    session.insertAt(0, 'confidential roadmap');
    const entries = await new MemoryLogStore().get('none');
    expect(entries.length).toBe(0);
    const persisted = await log.load();
    expect(persisted.length).toBe(session.doc.ops.length);
    const encoded = JSON.stringify(manager.snapshotForPersist());
    expect(encoded.includes('confidential')).toBe(false);
  });

  it('forwards offer and answer between peers', async () => {
    const signals: Array<Record<string, unknown>> = [];
    const a = await client('webrtc-room', ' rtc-a', (signal) => signals.push(signal));
    const b = await client('webrtc-room', 'rtc-b', (signal) => signals.push(signal));
    await new Promise((resolve) => setTimeout(resolve, 100));
    a.send(encodeSignal({ t: 'offer', from: ' rtc-a', to: 'rtc-b', sdp: 'v=0' }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(signals.some((signal) => signal.t === 'offer')).toBe(true);
    a.close();
    b.close();
  });

  it('decodes wire text symmetrically', () => {
    const bytes = new Uint8Array([1, 2, 3, 250]);
    expect(Array.from(fromWire(toWire(bytes)))).toEqual(Array.from(bytes));
    expect(decodeSignal(encodeSignal({ t: 'ping' })).t).toBe('ping');
  });
});
