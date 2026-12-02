/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { decodeOps, encodeOps } from '../crdt/codec.js';
import { docFromSnapshot, type Doc, type Op } from '../crdt/doc.js';
import type { AgentId } from '../crdt/ids.js';
import { open, seal, type Key } from '../crypto/secretbox.js';
import { toBase64Url, fromBase64Url, utf8Encode, utf8Decode } from '../util/bytes.js';
import { diffText, type DiffSegment } from './diff.js';
import type { KvStore } from './kv.js';

export interface SnapshotMeta {
  id: string;
  ts: number;
  opCount: number;
  label: string;
  author: string;
  chars: number;
}

interface SnapshotPayload {
  meta: SnapshotMeta;
  ops: string;
}

export class History {
  constructor(
    private readonly kv: KvStore,
    private readonly room: string,
    private readonly key: Key,
  ) {}

  private keyFor(id: string): string {
    return `snap:${this.room}:${id}`;
  }

  async record(doc: Doc, label: string, ts = Date.now(), id = `${ts}-${doc.agent}-${doc.ops.length}`): Promise<SnapshotMeta> {
    const meta: SnapshotMeta = {
      id,
      ts,
      opCount: doc.ops.length,
      label,
      author: doc.agent,
      chars: Array.from(doc.text()).length,
    };
    const payload: SnapshotPayload = { meta, ops: toBase64Url(encodeOps(doc.snapshot())) };
    const plain = utf8Encode(JSON.stringify(payload));
    const sealed = seal(this.key, plain, utf8Encode(this.room));
    await this.kv.put(this.keyFor(id), sealed);
    return meta;
  }

  async list(): Promise<SnapshotMeta[]> {
    const keys = await this.kv.list(`snap:${this.room}:`);
    const out: SnapshotMeta[] = [];
    for (const key of keys) {
      const sealed = await this.kv.get(key);
      if (sealed === null) continue;
      try {
        out.push(this.decode(sealed).meta);
      } catch {
        // A snapshot sealed with a different key is unreadable; keep it out of
        // the list instead of failing the whole panel.
      }
    }
    return out.sort((a, b) => b.ts - a.ts);
  }

  async restore(id: string, agent: AgentId): Promise<Doc> {
    const sealed = await this.kv.get(this.keyFor(id));
    if (sealed === null) throw new Error(`snapshot ${id} not found`);
    const payload = this.decode(sealed);
    const ops = decodeOps(fromBase64Url(payload.ops));
    return docFromSnapshot(ops, agent);
  }

  async diffAgainst(id: string, current: Doc): Promise<DiffSegment[]> {
    const previous = await this.restore(id, current.agent);
    return diffText(previous.text(), current.text());
  }

  async remove(id: string): Promise<void> {
    await this.kv.delete(this.keyFor(id));
  }

  private decode(sealed: Uint8Array): SnapshotPayload {
    const plain = open(this.key, sealed, utf8Encode(this.room));
    return JSON.parse(utf8Decode(plain)) as SnapshotPayload;
  }
}

export async function snapshotOps(ops: Op[]): Promise<Uint8Array> {
  return encodeOps(ops);
}
