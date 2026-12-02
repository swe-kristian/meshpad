/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { decodeSignal, encodeSignal, type Signal } from './messages.js';

export interface DataChannelLike {
  label: string;
  readyState: string;
  send(data: Uint8Array): void;
  close(): void;
  addEventListener(type: 'message' | 'open' | 'close', handler: (event: { data?: unknown }) => void): void;
}

export interface PeerConnectionLike {
  connectionState: string;
  createDataChannel(label: string): DataChannelLike;
  setLocalDescription(description: { type: string; sdp: string }): Promise<void>;
  setRemoteDescription(description: { type: string; sdp: string }): Promise<void>;
  createOffer(): Promise<{ type: string; sdp: string }>;
  createAnswer(): Promise<{ type: string; sdp: string }>;
  addIceCandidate(candidate: { candidate: string }): Promise<void>;
  close(): void;
  onicecandidate: ((event: { candidate: { candidate: string } | null }) => void) | null;
  ondatachannel: ((event: { channel: DataChannelLike }) => void) | null;
}

export type ConnectionFactory = () => PeerConnectionLike;

export type PeerRole = 'host' | 'guest';

export interface MeshOptions {
  self: string;
  room: string;
  sendSignal: (signal: Signal) => void;
  createConnection: ConnectionFactory;
  directTimeoutMs?: number;
  relayHopLimit?: number;
  onPeerChange?: (peers: Array<{ peer: string; name: string; relay: boolean }>) => void;
}

interface PeerState {
  name: string;
  connection: PeerConnectionLike | null;
  channel: DataChannelLike | null;
  relay: boolean;
  makingOffer: boolean;
  opened: number;
}

/**
 * Star topology. Every peer opens a data channel to the room host, and the host
 * relays frames to the rest. If a direct channel is not open within the
 * timeout, frames for that peer are forwarded through the host instead; the
 * relay flag is reported to the UI so users can see the degraded path.
 */
export class PeerMesh {
  private readonly peers = new Map<string, PeerState>();
  private readonly self: string;
  private readonly room: string;
  private readonly sendSignal: (signal: Signal) => void;
  private readonly createConnection: ConnectionFactory;
  private readonly directTimeoutMs: number;
  private readonly relayHopLimit: number;
  private readonly onPeerChange: ((peers: Array<{ peer: string; name: string; relay: boolean }>) => void) | undefined;
  private frameHandlers: Array<(from: string, data: Uint8Array, viaRelay: boolean) => void> = [];
  private hostId = '';

  constructor(options: MeshOptions) {
    this.self = options.self;
    this.room = options.room;
    this.sendSignal = options.sendSignal;
    this.createConnection = options.createConnection;
    this.directTimeoutMs = options.directTimeoutMs ?? 4000;
    this.relayHopLimit = options.relayHopLimit ?? 1;
    this.onPeerChange = options.onPeerChange;
  }

  setHost(host: string): void {
    this.hostId = host;
  }

  isHost(): boolean {
    return this.hostId === '' || this.hostId === this.self;
  }

  onFrame(handler: (from: string, data: Uint8Array, viaRelay: boolean) => void): void {
    this.frameHandlers.push(handler);
  }

  sendToAll(data: Uint8Array): void {
    for (const [peer, state] of this.peers) {
      this.sendTo(peer, data);
      void state;
    }
  }

  sendTo(peer: string, data: Uint8Array): void {
    const state = this.peers.get(peer);
    if (state === undefined) return;
    if (state.channel !== null && state.channel.readyState === 'open') {
      state.channel.send(data);
      return;
    }
    if (this.hostId !== '' && this.hostId !== this.self && peer !== this.hostId) {
      this.sendSignal({ t: 'relay', from: this.self, to: peer, data: toWireText(data) });
      state.relay = true;
    }
  }

  handleSignal(signal: Signal): void {
    switch (signal.t) {
      case 'welcome':
        this.setHost(signal.peers[0]?.peer ?? this.self);
        for (const peer of signal.peers) {
          if (peer.peer === this.self) continue;
          this.ensurePeer(peer.peer, peer.name);
        }
        if (this.isHost()) {
          for (const peer of signal.peers) {
            if (peer.peer === this.self) continue;
            this.offerTo(peer.peer);
          }
        } else {
          this.offerTo(this.hostId);
        }
        break;
      case 'peer-joined':
        this.ensurePeer(signal.peer, signal.name);
        if (this.isHost()) this.offerTo(signal.peer);
        break;
      case 'peer-left':
        this.dropPeer(signal.peer);
        break;
      case 'offer':
        this.onOffer(signal.from, signal.sdp);
        break;
      case 'answer':
        this.onAnswer(signal.from, signal.sdp);
        break;
      case 'ice':
        this.onIce(signal.from, signal.candidate);
        break;
      case 'relay':
        this.onRelay(signal.from, signal.to, signal.data);
        break;
      default:
        break;
    }
  }

  peerList(): Array<{ peer: string; name: string; relay: boolean }> {
    return [...this.peers.entries()].map(([peer, state]) => ({ peer, name: state.name, relay: state.relay }));
  }

  close(): void {
    for (const state of this.peers.values()) {
      state.channel?.close();
      state.connection?.close();
    }
    this.peers.clear();
    this.notify();
  }

  private ensurePeer(peer: string, name: string): PeerState {
    const existing = this.peers.get(peer);
    if (existing !== undefined) return existing;
    const state: PeerState = { name, connection: null, channel: null, relay: false, makingOffer: false, opened: 0 };
    this.peers.set(peer, state);
    this.notify();
    return state;
  }

  private offerTo(peer: string): void {
    const state = this.peers.get(peer);
    if (state === undefined || state.makingOffer) return;
    const connection = this.createConnection();
    state.connection = connection;
    state.makingOffer = true;
    const channel = connection.createDataChannel('meshpad');
    state.channel = channel;
    this.wireChannel(peer, state, channel);
    connection.onicecandidate = (event) => {
      if (event.candidate !== null) {
        this.sendSignal({ t: 'ice', from: this.self, to: peer, candidate: event.candidate.candidate });
      }
    };
    void connection
      .createOffer()
      .then(async (offer) => {
        await connection.setLocalDescription(offer);
        this.sendSignal({ t: 'offer', from: this.self, to: peer, sdp: offer.sdp });
      })
      .catch(() => {
        state.makingOffer = false;
        state.relay = true;
        this.notify();
      });
  }

  private async onOffer(from: string, sdp: string): Promise<void> {
    const state = this.ensurePeer(from, from);
    const connection = state.connection ?? this.createConnection();
    state.connection = connection;
    connection.ondatachannel = (event) => {
      state.channel = event.channel;
      this.wireChannel(from, state, event.channel);
    };
    connection.onicecandidate = (event) => {
      if (event.candidate !== null) {
        this.sendSignal({ t: 'ice', from: this.self, to: from, candidate: event.candidate.candidate });
      }
    };
    try {
      await connection.setRemoteDescription({ type: 'offer', sdp });
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      this.sendSignal({ t: 'answer', from: this.self, to: from, sdp: answer.sdp });
    } catch {
      state.relay = true;
      this.notify();
    }
  }

  private async onAnswer(from: string, sdp: string): Promise<void> {
    const state = this.peers.get(from);
    if (state === undefined || state.connection === null) return;
    try {
      await state.connection.setRemoteDescription({ type: 'answer', sdp });
    } catch {
      state.relay = true;
      this.notify();
    }
  }

  private async onIce(from: string, candidate: string): Promise<void> {
    const state = this.peers.get(from);
    if (state === undefined || state.connection === null) return;
    try {
      await state.connection.addIceCandidate({ candidate });
    } catch {
      // Trickle candidates that arrive before the remote description are
      // dropped; the next candidate or the relay path recovers.
    }
  }

  private onRelay(from: string, to: string, data: string): void {
    const bytes = fromWireText(data);
    if (to === this.self) {
      this.dispatch(from, bytes, true);
      return;
    }
    if (this.isHost() && this.relayHopLimit > 0 && this.peers.has(to)) {
      const state = this.peers.get(to);
      if (state !== undefined && state.channel !== null && state.channel.readyState === 'open') {
        state.channel.send(bytes);
      } else {
        this.sendSignal({ t: 'relay', from, to, data });
      }
    }
  }

  private wireChannel(peer: string, state: PeerState, channel: DataChannelLike): void {
    channel.addEventListener('open', () => {
      state.opened = Date.now();
      state.relay = false;
      this.notify();
    });
    channel.addEventListener('message', (event) => {
      const data = event.data;
      if (data instanceof ArrayBuffer) {
        this.dispatch(peer, new Uint8Array(data), false);
      } else if (Array.isArray(data)) {
        this.dispatch(peer, new Uint8Array(data), false);
      }
    });
    channel.addEventListener('close', () => {
      state.channel = null;
      this.notify();
    });
    setTimeout(() => {
      if (state.channel === null || state.channel.readyState !== 'open') {
        state.relay = true;
        this.notify();
      }
    }, this.directTimeoutMs);
  }

  private dispatch(from: string, data: Uint8Array, viaRelay: boolean): void {
    for (const handler of this.frameHandlers) handler(from, data, viaRelay);
  }

  private dropPeer(peer: string): void {
    const state = this.peers.get(peer);
    if (state === undefined) return;
    state.channel?.close();
    state.connection?.close();
    this.peers.delete(peer);
    this.notify();
  }

  private notify(): void {
    this.onPeerChange?.(this.peerList());
  }
}

function toWireText(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function fromWireText(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export { encodeSignal, decodeSignal };
