/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Op } from '../crdt/doc.js';
import { decodeOps, encodeOps } from '../crdt/codec.js';

export interface LogStore {
  get(room: string): Promise<Uint8Array[]>;
  append(room: string, entry: Uint8Array): Promise<void>;
  clear(room: string): Promise<void>;
  keys(): Promise<string[]>;
}

export interface IndexedDbLike {
  open(name: string, version: number): IDBRequest;
}

interface WindowWithIDB {
  indexedDB?: IDBFactory;
}

/**
 * Offline op log. Entries are sealed bytes, so a browser profile holding the
 * database never contains plaintext document content.
 */
export class OpLog {
  constructor(
    private readonly store: LogStore,
    private readonly room: string,
  ) {}

  async load(): Promise<Op[]> {
    const entries = await this.store.get(this.room);
    const ops: Op[] = [];
    for (const entry of entries) {
      try {
        ops.push(...decodeOps(entry));
      } catch {
        // A partial entry from a crashed write is skipped; the next append
        // starts a fresh entry so one bad record cannot poison the room.
      }
    }
    return ops;
  }

  async append(ops: Op[]): Promise<void> {
    if (ops.length === 0) return;
    await this.store.append(this.room, encodeOps(ops));
  }

  async clear(): Promise<void> {
    await this.store.clear(this.room);
  }
}

export class MemoryLogStore implements LogStore {
  private readonly rooms = new Map<string, Uint8Array[]>();

  async get(room: string): Promise<Uint8Array[]> {
    return (this.rooms.get(room) ?? []).slice();
  }

  async append(room: string, entry: Uint8Array): Promise<void> {
    const list = this.rooms.get(room) ?? [];
    list.push(entry);
    this.rooms.set(room, list);
  }

  async clear(room: string): Promise<void> {
    this.rooms.delete(room);
  }

  async keys(): Promise<string[]> {
    return [...this.rooms.keys()];
  }
}

export class IndexedDbLogStore implements LogStore {
  constructor(private readonly factory: IDBFactory, private readonly name = 'meshpad-log') {}

  static fromGlobal(name = 'meshpad-log'): IndexedDbLogStore | null {
    const scope = globalThis as WindowWithIDB;
    if (scope.indexedDB === undefined) return null;
    return new IndexedDbLogStore(scope.indexedDB, name);
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('ops')) {
          const store = db.createObjectStore('ops', { keyPath: 'id', autoIncrement: true });
          store.createIndex('room', 'room', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('failed to open op log'));
    });
  }

  async get(room: string): Promise<Uint8Array[]> {
    const db = await this.openDb();
    try {
      return await new Promise<Uint8Array[]>((resolve, reject) => {
        const tx = db.transaction('ops', 'readonly');
        const request = tx.objectStore('ops').index('room').getAll(room);
        request.onsuccess = () => {
          const rows = request.result as Array<{ data: ArrayBuffer }>;
          resolve(rows.map((row) => new Uint8Array(row.data)));
        };
        request.onerror = () => reject(request.error ?? new Error('failed to read op log'));
      });
    } finally {
      db.close();
    }
  }

  async append(room: string, entry: Uint8Array): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('ops', 'readwrite');
        tx.objectStore('ops').add({ room, data: entry.buffer.slice(entry.byteOffset, entry.byteOffset + entry.byteLength) });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('failed to append op log'));
      });
    } finally {
      db.close();
    }
  }

  async clear(room: string): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('ops', 'readwrite');
        const store = tx.objectStore('ops');
        const request = store.index('room').openKeyCursor(IDBKeyRange.only(room));
        request.onsuccess = () => {
          const cursor = request.result;
          if (cursor === null) return;
          store.delete(cursor.primaryKey);
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('failed to clear op log'));
      });
    } finally {
      db.close();
    }
  }

  async keys(): Promise<string[]> {
    const db = await this.openDb();
    try {
      return await new Promise<string[]>((resolve, reject) => {
        const tx = db.transaction('ops', 'readonly');
        const request = tx.objectStore('ops').getAll();
        request.onsuccess = () => {
          const rows = request.result as Array<{ room: string }>;
          resolve([...new Set(rows.map((row) => row.room))]);
        };
        request.onerror = () => reject(request.error ?? new Error('failed to list rooms'));
      });
    } finally {
      db.close();
    }
  }
}
