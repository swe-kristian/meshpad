/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface KvStore {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, data: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export class MemoryKv implements KvStore {
  private readonly map = new Map<string, Uint8Array>();

  async get(key: string): Promise<Uint8Array | null> {
    const found = this.map.get(key);
    return found === undefined ? null : found.slice();
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    this.map.set(key, data.slice());
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  async list(prefix: string): Promise<string[]> {
    return [...this.map.keys()].filter((key) => key.startsWith(prefix)).sort();
  }
}

export class IndexedDbKv implements KvStore {
  constructor(private readonly factory: IDBFactory, private readonly name = 'meshpad-kv') {}

  static fromGlobal(name = 'meshpad-kv'): IndexedDbKv | null {
    const scope = globalThis as { indexedDB?: IDBFactory };
    if (scope.indexedDB === undefined) return null;
    return new IndexedDbKv(scope.indexedDB, name);
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv', { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('failed to open kv store'));
    });
  }

  async get(key: string): Promise<Uint8Array | null> {
    const db = await this.openDb();
    try {
      return await new Promise<Uint8Array | null>((resolve, reject) => {
        const request = db.transaction('kv', 'readonly').objectStore('kv').get(key);
        request.onsuccess = () => {
          const row = request.result as { data: ArrayBuffer } | undefined;
          resolve(row === undefined ? null : new Uint8Array(row.data));
        };
        request.onerror = () => reject(request.error ?? new Error('kv get failed'));
      });
    } finally {
      db.close();
    }
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ key, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('kv put failed'));
      });
    } finally {
      db.close();
    }
  }

  async delete(key: string): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('kv delete failed'));
      });
    } finally {
      db.close();
    }
  }

  async list(prefix: string): Promise<string[]> {
    const db = await this.openDb();
    try {
      return await new Promise<string[]>((resolve, reject) => {
        const request = db.transaction('kv', 'readonly').objectStore('kv').getAllKeys();
        request.onsuccess = () => resolve((request.result as string[]).filter((key) => key.startsWith(prefix)).sort());
        request.onerror = () => reject(request.error ?? new Error('kv list failed'));
      });
    } finally {
      db.close();
    }
  }
}
