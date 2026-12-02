/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { clockCovers, cloneClock, emptyClock, tick, type VectorClock } from './clock.js';
import { compareIds, idKey, type AgentId, type OpId } from './ids.js';
import { LwwMap, type JsonValue } from './lww.js';
import { BOLD, ITALIC, TextTree, UNDERLINE, type RenderedText, type TextNode } from './text.js';
import { randomBytes } from '../util/bytes.js';

export type Op =
  | { t: 'i'; id: OpId; origin: OpId | null; ch: string }
  | { t: 'd'; id: OpId; targets: OpId[]; vc: VectorClock }
  | { t: 'f'; id: OpId; from: OpId; to: OpId; set: number; clear: number; vc: VectorClock }
  | { t: 'm'; id: OpId; key: string; value: JsonValue };

export interface DocStats {
  ops: number;
  atoms: number;
  tombstones: number;
  spans: number;
  meta: number;
  pending: number;
  agents: number;
}

export interface GcReport {
  scanned: number;
  removed: number;
}

export interface PresenceEntry {
  agent: string;
  name: string;
  color: string;
  cursor: number;
  anchor: number;
  ts: number;
}

export function newAgent(): AgentId {
  return Array.from(randomBytes(6))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export class Doc {
  readonly agent: AgentId;
  readonly tree = new TextTree();
  readonly meta = new LwwMap();
  readonly ops: Op[] = [];
  private readonly applied = new Set<string>();
  private readonly deleteClocks = new Map<string, VectorClock>();
  private pending: Op[] = [];
  private liveCache: TextNode[] | null = null;
  clock: VectorClock = emptyClock();

  constructor(agent: AgentId) {
    this.agent = agent;
  }

  nextId(): OpId {
    return { agent: this.agent, seq: tick(this.clock, this.agent) };
  }

  apply(op: Op): boolean {
    const key = idKey(op.id);
    if (this.applied.has(key)) {
      return false;
    }
    if (!this.ready(op)) {
      this.pending.push(op);
      return false;
    }
    this.commit(op);
    this.retryPending();
    return true;
  }

  applyAll(ops: Op[]): number {
    let applied = 0;
    for (const op of ops) {
      if (this.apply(op)) applied++;
    }
    return applied;
  }

  merge(other: Doc): number {
    return this.applyAll(other.ops);
  }

  text(): string {
    return this.tree.render().text;
  }

  render(): RenderedText {
    return this.tree.render();
  }

  liveNodes(): TextNode[] {
    if (this.liveCache === null) this.liveCache = this.tree.live();
    return this.liveCache;
  }

  insertAt(index: number, text: string): Op[] {
    const live = this.liveNodes();
    const at = Math.max(0, Math.min(index, live.length));
    let origin: OpId | null = at === 0 ? null : live[at - 1].id;
    const out: Op[] = [];
    const appending = at === live.length;
    for (const ch of Array.from(text)) {
      const id = this.nextId();
      const op: Op = { t: 'i', id, origin, ch };
      this.commit(op);
      if (appending) {
        const node = this.tree.get(id);
        if (node !== undefined) this.liveCache?.push(node);
      }
      origin = id;
      out.push(op);
    }
    if (!appending) this.liveCache = null;
    return out;
  }

  deleteRange(from: number, to: number): Op | null {
    const live = this.liveNodes();
    const start = Math.max(0, Math.min(from, live.length));
    const end = Math.max(start, Math.min(to, live.length));
    if (start === end) return null;
    const targets = live.slice(start, end).map((node) => node.id);
    const op: Op = { t: 'd', id: this.nextId(), targets, vc: cloneClock(this.clock) };
    this.commit(op);
    this.liveCache?.splice(start, end - start);
    return op;
  }

  formatRange(from: number, to: number, set: number, clear = 0): Op | null {
    const live = this.liveNodes();
    const start = Math.max(0, Math.min(from, live.length));
    const end = Math.max(start, Math.min(to, live.length));
    if (start === end) return null;
    const first = live[start];
    const last = live[end - 1];
    if (first === undefined || last === undefined) return null;
    const op: Op = {
      t: 'f',
      id: this.nextId(),
      from: first.id,
      to: last.id,
      set,
      clear,
      vc: cloneClock(this.clock),
    };
    this.commit(op);
    return op;
  }

  setMeta(key: string, value: JsonValue): Op {
    const op: Op = { t: 'm', id: this.nextId(), key, value };
    this.commit(op);
    return op;
  }

  setPresence(entry: Omit<PresenceEntry, 'agent'> & { agent?: string }): Op {
    return this.setMeta(`presence:${this.agent}`, {
      name: entry.name,
      color: entry.color,
      cursor: entry.cursor,
      anchor: entry.anchor,
      ts: entry.ts,
    } satisfies JsonValue);
  }

  presence(now: number, ttlMs = 30000): PresenceEntry[] {
    const out: PresenceEntry[] = [];
    for (const key of this.meta.keysWithPrefix('presence:')) {
      const value = this.meta.get(key) as { [key: string]: JsonValue } | undefined;
      if (value === undefined) continue;
      const ts = typeof value.ts === 'number' ? value.ts : 0;
      if (now - ts > ttlMs) continue;
      out.push({
        agent: key.slice('presence:'.length),
        name: typeof value.name === 'string' ? value.name : 'peer',
        color: typeof value.color === 'string' ? value.color : '#8a8a8a',
        cursor: typeof value.cursor === 'number' ? value.cursor : 0,
        anchor: typeof value.anchor === 'number' ? value.anchor : 0,
        ts,
      });
    }
    return out.sort((a, b) => (a.agent < b.agent ? -1 : 1));
  }

  snapshot(): Op[] {
    return this.ops.slice();
  }

  /**
   * Drops tombstones only when the deleting op is causally stable at this
   * replica and the tombstone has no live descendants. A live descendant keeps
   * its tombstone ancestor so remote inserts anchored to that ancestor still
   * find it. This is conservative; it never changes document order.
   */
  gc(): GcReport {
    let scanned = 0;
    let removed = 0;
    const candidates: TextNode[] = [];
    this.tree.walk((node) => {
      if (node !== this.tree.root && node.deleted) candidates.push(node);
    });
    for (const node of candidates) {
      scanned++;
      const vc = this.deleteClocks.get(idKey(node.id));
      if (vc === undefined || !clockCovers(this.clock, vc)) continue;
      if (!this.subtreeDead(node)) continue;
      const before = this.tree.nodes.size;
      this.tree.detach(node);
      removed += before - this.tree.nodes.size;
      this.liveCache = null;
    }
    return { scanned, removed };
  }

  stats(): DocStats {
    let tombstones = 0;
    this.tree.walk((node) => {
      if (node !== this.tree.root && node.deleted) tombstones++;
    });
    return {
      ops: this.ops.length,
      atoms: this.tree.nodes.size - 1,
      tombstones,
      spans: this.tree.spans.length,
      meta: this.meta.size,
      pending: this.pending.length,
      agents: Object.keys(this.clock).length,
    };
  }

  causalFrontier(): VectorClock {
    return cloneClock(this.clock);
  }

  pendingOps(): Op[] {
    return this.pending.slice();
  }

  private ready(op: Op): boolean {
    switch (op.t) {
      case 'i':
        return op.origin === null || this.tree.has(op.origin);
      case 'd':
        return op.targets.every((target) => this.tree.has(target));
      case 'f':
        return this.tree.has(op.from) && this.tree.has(op.to);
      case 'm':
        return true;
      default:
        return false;
    }
  }

  private commit(op: Op): void {
    const key = idKey(op.id);
    if (this.applied.has(key)) return;
    switch (op.t) {
      case 'i':
        this.tree.insert(op.id, op.ch, op.origin);
        break;
      case 'd':
        for (const target of op.targets) {
          if (this.tree.delete(target)) {
            const previous = this.deleteClocks.get(idKey(target));
            this.deleteClocks.set(idKey(target), previous === undefined ? op.vc : maxClock(previous, op.vc));
          }
        }
        break;
      case 'f':
        this.tree.addSpan({ id: op.id, from: op.from, to: op.to, set: op.set, clear: op.clear });
        break;
      case 'm':
        this.meta.set(op.key, op.value, op.id);
        break;
      default:
        break;
    }
    if (op.t === 'i') this.liveCache = null;
    this.applied.add(key);
    this.ops.push(op);
    const agent = op.id.agent;
    if ((this.clock[agent] ?? 0) < op.id.seq) {
      this.clock[agent] = op.id.seq;
    }
  }

  private retryPending(): void {
    if (this.pending.length === 0) return;
    let progress = true;
    while (progress && this.pending.length > 0) {
      progress = false;
      const still: Op[] = [];
      for (const op of this.pending) {
        const key = idKey(op.id);
        if (this.applied.has(key)) continue;
        if (this.ready(op)) {
          this.commit(op);
          progress = true;
        } else {
          still.push(op);
        }
      }
      this.pending = still;
    }
  }

  private subtreeDead(node: TextNode): boolean {
    if (!node.deleted) return false;
    for (const child of node.children) {
      if (!this.subtreeDead(child)) return false;
    }
    return true;
  }
}

export function maxClock(a: VectorClock, b: VectorClock): VectorClock {
  const out: VectorClock = { ...a };
  for (const [agent, seq] of Object.entries(b)) {
    if (seq > (out[agent] ?? 0)) out[agent] = seq;
  }
  return out;
}

export function docFromSnapshot(ops: Op[], agent: AgentId): Doc {
  const doc = new Doc(agent);
  doc.applyAll(ops);
  return doc;
}

export { BOLD, ITALIC, UNDERLINE, compareIds };
