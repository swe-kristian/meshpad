/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type TransportState = 'idle' | 'connecting' | 'open' | 'closed';

export interface Transport {
  readonly state: TransportState;
  send(data: Uint8Array): void;
  close(): void;
  onMessage(handler: (data: Uint8Array) => void): void;
  onState(handler: (state: TransportState) => void): void;
}

type Handler<S, T> = (payload: T) => S;

/**
 * In-process transport for tests and benchmarks. Two ends of a pair deliver
 * synchronously so latency measurements exclude the event loop on purpose;
 * benchmarks that want queueing use the queued variant.
 */
export class MemoryTransport implements Transport {
  state: TransportState = 'open';
  private peer: MemoryTransport | null = null;
  private messageHandlers: Array<Handler<void, Uint8Array>> = [];
  private stateHandlers: Array<Handler<void, TransportState>> = [];
  queued = false;

  static pair(): [MemoryTransport, MemoryTransport] {
    const a = new MemoryTransport();
    const b = new MemoryTransport();
    a.peer = b;
    b.peer = a;
    return [a, b];
  }

  send(data: Uint8Array): void {
    const target = this.peer;
    if (target === null || target.state !== 'open') {
      throw new Error('transport peer is not connected');
    }
    const copy = data.slice();
    if (this.queued) {
      queueMicrotask(() => target.deliver(copy));
    } else {
      target.deliver(copy);
    }
  }

  close(): void {
    this.state = 'closed';
    for (const handler of this.stateHandlers) handler('closed');
    if (this.peer !== null && this.peer.state !== 'closed') {
      this.peer.state = 'closed';
      for (const handler of this.peer.stateHandlers) handler('closed');
    }
  }

  onMessage(handler: Handler<void, Uint8Array>): void {
    this.messageHandlers.push(handler);
  }

  onState(handler: Handler<void, TransportState>): void {
    this.stateHandlers.push(handler);
  }

  private deliver(data: Uint8Array): void {
    for (const handler of this.messageHandlers) handler(data);
  }
}

export interface SocketLike {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array): void;
  close(): void;
  addEventListener(type: string, handler: (event: { data?: unknown }) => void): void;
  removeEventListener(type: string, handler: (event: { data?: unknown }) => void): void;
}

export const OPEN_STATE = 1;

/**
 * Binary transport over a WebSocket, browser or `ws`. Signaling uses JSON text
 * frames on the same socket; this wrapper only carries sealed binary frames.
 */
export class WebSocketTransport implements Transport {
  state: TransportState = 'connecting';
  private messageHandlers: Array<Handler<void, Uint8Array>> = [];
  private stateHandlers: Array<Handler<void, TransportState>> = [];

  constructor(private readonly socket: SocketLike) {
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('message', (event) => {
      const data = event.data;
      if (data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(data);
        for (const handler of this.messageHandlers) handler(bytes);
      } else if (Array.isArray(data)) {
        const bytes = new Uint8Array(data);
        for (const handler of this.messageHandlers) handler(bytes);
      }
    });
    socket.addEventListener('open', () => {
      this.state = 'open';
      for (const handler of this.stateHandlers) handler('open');
    });
    socket.addEventListener('close', () => {
      this.state = 'closed';
      for (const handler of this.stateHandlers) handler('closed');
    });
    socket.addEventListener('error', () => {
      this.state = 'closed';
      for (const handler of this.stateHandlers) handler('closed');
    });
    if (socket.readyState === OPEN_STATE) {
      this.state = 'open';
    }
  }

  send(data: Uint8Array): void {
    if (this.state !== 'open') {
      throw new Error('socket is not open');
    }
    this.socket.send(data);
  }

  close(): void {
    this.socket.close();
  }

  onMessage(handler: Handler<void, Uint8Array>): void {
    this.messageHandlers.push(handler);
  }

  onState(handler: Handler<void, TransportState>): void {
    this.stateHandlers.push(handler);
  }
}
