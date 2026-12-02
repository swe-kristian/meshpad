/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compareIds, idKey, type OpId } from './ids.js';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface LwwEntry {
  value: JsonValue;
  src: OpId;
}

/**
 * Last-writer-wins register per key. The winner is the largest op id, which is
 * a total order over all writes, so replicas agree without comparing wall-clock
 * time. Presence entries are keyed per agent, so two peers never fight over one
 * cursor slot.
 */
export class LwwMap {
  private readonly entries = new Map<string, LwwEntry>();

  set(key: string, value: JsonValue, src: OpId): boolean {
    const current = this.entries.get(key);
    if (current !== undefined && compareIds(current.src, src) >= 0) {
      return false;
    }
    this.entries.set(key, { value, src });
    return true;
  }

  get(key: string): JsonValue | undefined {
    return this.entries.get(key)?.value;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  entriesList(): Array<[string, LwwEntry]> {
    return [...this.entries.entries()];
  }

  keysWithPrefix(prefix: string): string[] {
    const out: string[] = [];
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) out.push(key);
    }
    return out;
  }

  merge(other: LwwMap): number {
    let changed = 0;
    for (const [key, entry] of other.entriesList()) {
      if (this.set(key, entry.value, entry.src)) changed++;
    }
    return changed;
  }

  get size(): number {
    return this.entries.size;
  }
}

export function metaKey(kind: 'meta' | 'presence' | 'cursor', agent: string): string {
  return `${kind}:${agent}`;
}

export function keyParts(key: string): { kind: string; agent: string } {
  const at = key.indexOf(':');
  if (at < 0) return { kind: key, agent: '' };
  return { kind: key.slice(0, at), agent: key.slice(at + 1) };
}

export function sameOp(a: OpId, b: OpId): boolean {
  return a.agent === b.agent && a.seq === b.seq;
}

export function opKey(id: OpId): string {
  return idKey(id);
}
