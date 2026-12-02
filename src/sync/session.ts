/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { decodeOps, encodeOps } from '../crdt/codec.js';
import { Doc, type Op } from '../crdt/doc.js';
import { FrameType, decodeFrame, encodeFrame } from '../crdt/frame.js';
import type { AgentId } from '../crdt/ids.js';
import { open, seal, type Key } from '../crypto/secretbox.js';
import type { OpLog } from './log.js';
import type { History, SnapshotMeta } from './history.js';

export const RESET_FLAG = 1;

export interface SessionOptions {
  room: string;
  agent: AgentId;
  key: Key;
  send: (bytes: Uint8Array) => void;
  log?: OpLog;
  history?: History;
  snapshotEvery?: number;
  now?: () => number;
  onRemote?: (ops: Op[], reset: boolean) => void;
}

export interface SessionStats {
  ops: number;
  sent: number;
  received: number;
  resets: number;
  snapshots: number;
  pendingLog: number;
}

/**
 * Owns the local replica and the sealed wire frames. The session never sees a
 * socket: `send` is injected so the same code runs in the browser over a
 * WebSocket data channel and in tests over an in-process transport.
 */
export class Session {
  doc: Doc;
  readonly room: string;
  readonly agent: AgentId;
  online = true;
  private readonly key: Key;
  private readonly send: (bytes: Uint8Array) => void;
  private readonly log: OpLog | undefined;
  private readonly history: History | undefined;
  private readonly snapshotEvery: number;
  private readonly now: () => number;
  private readonly onRemote: ((ops: Op[], reset: boolean) => void) | undefined;
  private sent = 0;
  private received = 0;
  private resets = 0;
  private snapshots = 0;
  private pendingLog = 0;
  private lastSnapshotOps = 0;

  constructor(options: SessionOptions) {
    this.agent = options.agent;
    this.room = options.room;
    this.doc = new Doc(options.agent);
    this.key = options.key;
    this.send = options.send;
    this.log = options.log;
    this.history = options.history;
    this.snapshotEvery = options.snapshotEvery ?? 250;
    this.now = options.now ?? (() => Date.now());
    this.onRemote = options.onRemote;
  }

  async loadOffline(): Promise<number> {
    if (this.log === undefined) return 0;
    const ops = await this.log.load();
    const applied = this.doc.applyAll(ops);
    this.pendingLog = 0;
    return applied;
  }

  insertAt(index: number, text: string): Op[] {
    return this.publish(this.doc.insertAt(index, text));
  }

  deleteRange(from: number, to: number): Op | null {
    const op = this.doc.deleteRange(from, to);
    if (op !== null) this.publish([op]);
    return op;
  }

  formatRange(from: number, to: number, set: number, clear = 0): Op | null {
    const op = this.doc.formatRange(from, to, set, clear);
    if (op !== null) this.publish([op]);
    return op;
  }

  setMeta(key: string, value: Parameters<Doc['setMeta']>[1]): Op {
    const op = this.doc.setMeta(key, value);
    this.publish([op]);
    return op;
  }

  updatePresence(entry: { name: string; color: string; cursor: number; anchor: number }): void {
    const op = this.doc.setPresence({ ...entry, ts: this.now() });
    this.publish([op]);
  }

  publish(ops: Op[]): Op[] {
    if (ops.length === 0) return ops;
    const frame = encodeFrame(FrameType.Ops, encodeOps(ops));
    let delivered = false;
    try {
      this.send(seal(this.key, frame, this.roomAad()));
      this.sent += ops.length;
      delivered = true;
    } catch {
      this.online = false;
    }
    this.pendingLog += ops.length;
    if (this.log !== undefined) {
      const pending = this.log.append(ops);
      void pending.then(
        () => {
          this.pendingLog -= ops.length;
        },
        () => {
          this.pendingLog -= ops.length;
          this.online = false;
        },
      );
    }
    if (delivered) this.maybeSnapshot();
    return ops;
  }

  receive(sealed: Uint8Array): Op[] {
    const frame = decodeFrame(open(this.key, sealed, this.roomAad()));
    const ops = decodeOps(frame.payload);
    this.received += ops.length;
    if ((frame.flags & RESET_FLAG) !== 0 && frame.type === FrameType.Snapshot) {
      this.doc = new Doc(this.agent);
      this.doc.applyAll(ops);
      this.resets++;
      this.onRemote?.(ops, true);
      return ops;
    }
    this.doc.applyAll(ops);
    this.onRemote?.(ops, false);
    this.maybeSnapshot();
    return ops;
  }

  async snapshot(label = 'manual'): Promise<SnapshotMeta | null> {
    if (this.history === undefined) return null;
    const meta = await this.history.record(this.doc, label, this.now());
    this.snapshots++;
    this.lastSnapshotOps = this.doc.ops.length;
    return meta;
  }

  async restore(id: string): Promise<Doc> {
    if (this.history === undefined) throw new Error('history is not configured');
    const restored = await this.history.restore(id, this.agent);
    this.doc = restored;
    const frame = encodeFrame(FrameType.Snapshot, encodeOps(this.doc.snapshot()), RESET_FLAG);
    this.send(seal(this.key, frame, this.roomAad()));
    this.resets++;
    return restored;
  }

  async flushLog(): Promise<void> {
    if (this.log === undefined) return;
    const ops = await this.log.load();
    if (ops.length > 0) {
      this.send(seal(this.key, encodeFrame(FrameType.Ops, encodeOps(ops)), this.roomAad()));
      this.sent += ops.length;
      await this.log.clear();
      this.pendingLog = 0;
    }
  }

  stats(): SessionStats {
    return {
      ops: this.doc.ops.length,
      sent: this.sent,
      received: this.received,
      resets: this.resets,
      snapshots: this.snapshots,
      pendingLog: this.pendingLog,
    };
  }

  private maybeSnapshot(): void {
    if (this.history === undefined) return;
    if (this.doc.ops.length - this.lastSnapshotOps < this.snapshotEvery) return;
    void this.snapshot('auto');
  }

  private roomAad(): Uint8Array {
    return new TextEncoder().encode(`meshpad-room-v1:${this.room}`);
  }
}
