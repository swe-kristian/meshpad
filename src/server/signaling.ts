/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { decodeSignal, encodeSignal, toWire, type LogEntry, type Signal } from '../sync/messages.js';
import type { WebSocket } from 'ws';

export interface RoomPeer {
  peer: string;
  name: string;
  socket: WebSocket;
  joinedAt: number;
}

export interface RoomState {
  peers: Map<string, RoomPeer>;
  log: LogEntry[];
  seq: number;
  createdAt: number;
}

export interface PersistedRoom {
  seq: number;
  createdAt: number;
  log: LogEntry[];
}

export class RoomStore {
  constructor(private readonly file: string | null) {}

  async load(): Promise<Record<string, PersistedRoom>> {
    if (this.file === null) return {};
    try {
      const { readFile } = await import('node:fs/promises');
      const raw = await readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, PersistedRoom>;
      return parsed !== null && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  async save(rooms: Record<string, PersistedRoom>): Promise<void> {
    if (this.file === null) return;
    const { writeFile, mkdir } = await import('node:fs/promises');
    const { dirname } = await import('node:path');
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(rooms), 'utf8');
  }
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomState>();
  private readonly store: RoomStore;
  private saveTimer: NodeJS.Timeout | null = null;
  private closed = false;
  startedAt = Date.now();

  constructor(store: RoomStore) {
    this.store = store;
  }

  async load(): Promise<void> {
    const persisted = await this.store.load();
    for (const [name, room] of Object.entries(persisted)) {
      this.rooms.set(name, { peers: new Map(), log: room.log ?? [], seq: room.seq ?? 0, createdAt: room.createdAt ?? Date.now() });
    }
  }

  room(name: string): RoomState | undefined {
    return this.rooms.get(name);
  }

  roomsList(): Array<{ room: string; peers: number; entries: number }> {
    return [...this.rooms.entries()].map(([room, state]) => ({ room, peers: state.peers.size, entries: state.log.length }));
  }

  join(roomName: string, peer: string, name: string, socket: WebSocket): Signal {
    const room = this.ensureRoom(roomName);
    room.peers.set(peer, { peer, name, socket, joinedAt: Date.now() });
    const peers = [...room.peers.values()].map((entry) => ({ peer: entry.peer, name: entry.name }));
    const others = peers.filter((entry) => entry.peer !== peer);
    for (const entry of room.peers.values()) {
      if (entry.peer === peer) continue;
      this.send(entry.socket, { t: 'peer-joined', peer, name });
    }
    const welcome: Signal = { t: 'welcome', room: roomName, peer, peers: others.length > 0 ? others : [{ peer, name }], log: room.log.slice(), seq: room.seq };
    this.send(socket, welcome);
    this.scheduleSave();
    return welcome;
  }

  leave(roomName: string, peer: string): void {
    const room = this.rooms.get(roomName);
    if (room === undefined) return;
    room.peers.delete(peer);
    for (const entry of room.peers.values()) {
      this.send(entry.socket, { t: 'peer-left', peer });
    }
    this.scheduleSave();
  }

  appendOps(roomName: string, from: string, data: string): LogEntry | null {
    const room = this.ensureRoom(roomName);
    if (room.log.length > 0) {
      const last = room.log[room.log.length - 1];
      if (last !== undefined && last.from === from && last.data === data) {
        return null;
      }
    }
    room.seq++;
    const entry: LogEntry = { seq: room.seq, from, data };
    room.log.push(entry);
    if (room.log.length > 5000) room.log.splice(0, room.log.length - 5000);
    for (const target of room.peers.values()) {
      if (target.peer === from) continue;
      this.send(target.socket, { t: 'ops', room: roomName, from, seq: entry.seq, data });
    }
    this.scheduleSave();
    return entry;
  }

  forward(target: string, signal: Signal): boolean {
    for (const room of this.rooms.values()) {
      const peer = room.peers.get(target);
      if (peer !== undefined) {
        this.send(peer.socket, signal);
        return true;
      }
    }
    return false;
  }

  relay(from: string, to: string, data: string): boolean {
    for (const room of this.rooms.values()) {
      if (!room.peers.has(from)) continue;
      const target = room.peers.get(to);
      if (target === undefined) return false;
      this.send(target.socket, { t: 'relay', from, to, data });
      return true;
    }
    return false;
  }

  send(socket: WebSocket, signal: Signal): void {
    if (socket.readyState !== 1) return;
    socket.send(encodeSignal(signal));
  }

  handleSocket(socket: WebSocket, onLeave: (room: string, peer: string) => void): void {
    let currentRoom = '';
    let currentPeer = '';
    socket.on('message', (raw: Buffer) => {
      if (raw.length > 0 && raw[0] !== 0x7b) {
        if (currentRoom !== '' && currentPeer !== '') {
          this.appendOps(currentRoom, currentPeer, toWire(new Uint8Array(raw)));
        }
        return;
      }
      let signal: Signal;
      try {
        signal = decodeSignal(raw.toString('utf8'));
      } catch {
        this.send(socket, { t: 'error', message: 'malformed signal' });
        return;
      }
      if (signal.t === 'join') {
        currentRoom = signal.room;
        currentPeer = signal.peer;
        this.join(signal.room, signal.peer, signal.name, socket);
        return;
      }
      if (currentRoom === '' || currentPeer === '') {
        this.send(socket, { t: 'error', message: 'join a room first' });
        return;
      }
      switch (signal.t) {
        case 'ops':
          this.appendOps(currentRoom, currentPeer, signal.data);
          break;
        case 'snapshot':
          this.appendOps(currentRoom, currentPeer, signal.data);
          break;
        case 'offer':
        case 'answer':
        case 'ice':
          this.forward(signal.to, signal);
          break;
        case 'relay':
          this.relay(currentPeer, signal.to, signal.data);
          break;
        case 'ping':
          this.send(socket, { t: 'pong' });
          break;
        default:
          break;
      }
    });
    socket.on('close', () => {
      if (currentRoom !== '' && currentPeer !== '') {
        this.leave(currentRoom, currentPeer);
        onLeave(currentRoom, currentPeer);
      }
    });
  }

  snapshotForPersist(): Record<string, PersistedRoom> {
    const out: Record<string, PersistedRoom> = {};
    for (const [name, room] of this.rooms) {
      out[name] = { seq: room.seq, createdAt: room.createdAt, log: room.log };
    }
    return out;
  }

  async flush(): Promise<void> {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.store.save(this.snapshotForPersist());
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.flush();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private ensureRoom(name: string): RoomState {
    const existing = this.rooms.get(name);
    if (existing !== undefined) return existing;
    const room: RoomState = { peers: new Map(), log: [], seq: 0, createdAt: Date.now() };
    this.rooms.set(name, room);
    return room;
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, 400);
  }
}
