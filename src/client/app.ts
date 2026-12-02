/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { BOLD, ITALIC, UNDERLINE } from '../crdt/text.js';
import { History, type SnapshotMeta } from '../sync/history.js';
import { MemoryKv } from '../sync/kv.js';
import { IndexedDbKv } from '../sync/kv.js';
import { IndexedDbLogStore, MemoryLogStore, OpLog, type LogStore } from '../sync/log.js';
import { Session } from '../sync/session.js';
import { diffText } from '../sync/diff.js';
import { buildShareUrl, parseShareUrl } from '../crypto/share.js';
import { deriveKey, decodeKdfParams } from '../crypto/kdf.js';
import { newAgent } from '../crdt/doc.js';
import { randomBytes } from '../util/bytes.js';
import { decodeSignal, encodeSignal, fromWire, type Signal } from '../sync/messages.js';
import { PeerMesh, type PeerConnectionLike } from '../sync/peer.js';
import { clear, el, rectAtOffset, selectionOffset, setCaret } from './dom.js';

export interface AppOptions {
  root: HTMLElement;
  signalUrl: string;
  room: string;
  key: Uint8Array;
  name: string;
  color: string;
  persist?: boolean;
}

const COLORS = ['#c66a3c', '#3c7fc6', '#4f8a4f', '#a05ac2', '#b09030', '#3c9c9c'];

export class EditorApp {
  private readonly root: HTMLElement;
  private readonly room: string;
  private readonly key: Uint8Array;
  private readonly name: string;
  private readonly color: string;
  session!: Session;
  private history!: History;
  private mesh!: PeerMesh;
  private socket: WebSocket | null = null;
  private editor!: HTMLDivElement;
  private presenceBox!: HTMLDivElement;
  private historyBox!: HTMLDivElement;
  private diffBox!: HTMLDivElement;
  private statusBox!: HTMLSpanElement;
  private modal!: HTMLDivElement;
  private shareInput!: HTMLInputElement;
  private online = false;
  private rendering = false;

  constructor(private readonly options: AppOptions) {
    this.root = options.root;
    this.room = options.room;
    this.key = options.key;
    this.name = options.name;
    this.color = options.color;
  }

  async mount(): Promise<void> {
    this.buildDom();
    const kv = this.options.persist === false ? new MemoryKv() : (IndexedDbKv.fromGlobal() ?? new MemoryKv());
    const logStore: LogStore = this.options.persist === false ? new MemoryLogStore() : (IndexedDbLogStore.fromGlobal() ?? new MemoryLogStore());
    this.history = new History(kv, this.room, this.key);
    const agent = this.loadAgent();
    this.session = new Session({
      room: this.room,
      agent,
      key: this.key,
      send: (bytes) => this.sendBytes(bytes),
      log: new OpLog(logStore, this.room),
      history: this.history,
      onRemote: () => this.render(),
    });
    const replayed = await this.session.loadOffline();
    this.mesh = new PeerMesh({
      self: agent,
      room: this.room,
      sendSignal: (signal) => this.socket?.send(encodeSignal(signal)),
      createConnection: () =>
        new (globalThis as unknown as { RTCPeerConnection: typeof RTCPeerConnection }).RTCPeerConnection({
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        }) as unknown as PeerConnectionLike,
      onPeerChange: (peers) => this.renderPeers(peers.map((peer) => ({ peer: peer.peer, name: peer.name, relay: peer.relay }))),
    });
    this.mesh.onFrame((from, data) => this.onFrame(from, data, true));
    this.renderPeers([]);
    this.connect();
    this.render();
    if (typeof WebSocket === 'undefined') {
      this.setOnline(false);
    } else {
      this.setStatus(replayed > 0 ? `offline replay: ${replayed} ops` : 'connecting');
    }
  }

  private buildDom(): void {
    const shell = el('div', 'shell');
    const bar = el('header', 'bar');
    const title = el('div', 'title');
    title.append(el('span', 'brand', 'meshpad'), el('span', 'room', `room ${this.room}`));
    const tools = el('div', 'tools');
    tools.append(
      this.button('B', 'bold', () => this.format(BOLD)),
      this.button('I', 'italic', () => this.format(ITALIC)),
      this.button('U', 'underline', () => this.format(UNDERLINE)),
      this.button('history', 'ghost', () => this.toggleHistory()),
      this.button('share', 'ghost', () => this.openShare()),
      this.button('snapshot', 'ghost', () => void this.session.snapshot('manual').then(() => this.renderHistory())),
    );
    this.statusBox = el('span', 'status off', 'offline');
    const right = el('div', 'right');
    right.append(this.statusBox);
    bar.append(title, tools, right);

    const body = el('div', 'body');
    const main = el('main', 'main');
    this.editor = el('div', 'editor');
    this.editor.setAttribute('contenteditable', 'true');
    this.editor.contentEditable = 'true';
    this.editor.spellcheck = false;
    this.editor.setAttribute('role', 'textbox');
    this.editor.setAttribute('aria-multiline', 'true');
    this.editor.setAttribute('aria-label', 'document');
    const overlay = el('div', 'overlay');
    this.presenceBox = el('div', 'presence');
    const aside = el('aside', 'aside');
    const asideHead = el('div', 'aside-head', 'history');
    this.historyBox = el('div', 'history-list');
    this.diffBox = el('div', 'diff hidden');
    aside.append(asideHead, this.historyBox, this.diffBox);
    main.append(this.editor, overlay);
    body.append(main, aside);
    shell.append(bar, body, this.presenceBox);

    this.modal = el('div', 'modal hidden');
    const card = el('div', 'modal-card');
    const head = el('div', 'modal-head', 'share link');
    this.shareInput = el('input', 'share-input') as HTMLInputElement;
    this.shareInput.readOnly = true;
    const close = this.button('close', 'ghost', () => this.modal.classList.add('hidden'));
    const copy = this.button('copy', 'primary', () => {
      void navigator.clipboard?.writeText(this.shareInput.value);
    });
    card.append(head, this.shareInput, copy, close);
    this.modal.append(card);

    this.root.append(shell, this.modal);
    this.editor.addEventListener('beforeinput', (event) => this.onInput(event));
    this.editor.addEventListener('keyup', () => this.pushCursor());
    this.editor.addEventListener('click', () => this.pushCursor());
    this.editor.addEventListener('input', () => {
      if (this.rendering) return;
      this.render();
    });
    window.addEventListener('online', () => this.connect());
    window.addEventListener('offline', () => this.setOnline(false));
  }

  private button(label: string, style: string, onClick: () => void): HTMLButtonElement {
    const node = el('button', `btn ${style}`, label);
    node.type = 'button';
    node.addEventListener('click', () => onClick());
    return node;
  }

  private connect(): void {
    if (typeof WebSocket === 'undefined') {
      this.setOnline(false);
      return;
    }
    if (this.socket !== null && this.socket.readyState <= 1) return;
    this.setOnline(false);
    const socket = new WebSocket(this.options.signalUrl);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.addEventListener('open', () => {
      this.setOnline(true);
      socket.send(encodeSignal({ t: 'join', room: this.room, peer: this.session.agent, name: this.name, cursor: 0 }));
      void this.session.flushLog().then(() => this.pushCursor());
      this.setStatus('syncing');
    });
    socket.addEventListener('message', (event) => {
      const data = event.data;
      if (typeof data === 'string') {
        this.onSignal(decodeSignal(data));
        return;
      }
      const bytes = new Uint8Array(data as ArrayBuffer);
      this.onFrame('server', bytes, false);
    });
    socket.addEventListener('close', () => {
      this.setOnline(false);
      this.setStatus('reconnecting');
      setTimeout(() => this.connect(), 2000);
    });
    socket.addEventListener('error', () => this.setOnline(false));
  }

  private onSignal(signal: Signal): void {
    if (signal.t === 'ops') {
      this.onFrame(signal.from, fromWire(signal.data), false);
      return;
    }
    if (signal.t === 'welcome') {
      for (const entry of signal.log) this.onFrame(entry.from, fromWire(entry.data), false);
      this.mesh.handleSignal(signal);
      return;
    }
    this.mesh.handleSignal(signal);
  }

  private onFrame(from: string, bytes: Uint8Array, viaRelay: boolean): void {
    if (from === this.session.agent) return;
    try {
      this.session.receive(bytes);
    } catch {
      // A frame from a peer holding a different key fails authentication and is
      // dropped; the editor keeps the local replica intact.
    }
    if (viaRelay) this.setStatus('relayed');
    this.render();
  }

  private sendBytes(bytes: Uint8Array): void {
    if (this.socket !== null && this.socket.readyState === 1) {
      this.socket.send(bytes);
      return;
    }
    this.setOnline(false);
  }

  private onInput(event: InputEvent): void {
    event.preventDefault();
    const offset = selectionOffset(this.editor);
    const inputType = event.inputType ?? '';
    if (inputType === 'insertText' || inputType === 'insertReplacementText') {
      const text = event.data ?? '';
      if (text.length > 0) this.session.insertAt(offset, text);
      this.setCaret(offset + Array.from(text).length);
    } else if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') {
      this.session.insertAt(offset, '\n');
      this.setCaret(offset + 1);
    } else if (inputType === 'deleteContentBackward') {
      this.session.deleteRange(Math.max(0, offset - 1), offset);
      this.setCaret(Math.max(0, offset - 1));
    } else if (inputType === 'deleteWordBackward') {
      const start = Math.max(0, offset - 1);
      this.session.deleteRange(start, offset);
      this.setCaret(start);
    } else if (inputType === 'deleteByCut') {
      const selection = document.getSelection();
      if (selection !== null && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const from = this.offsetOfNode(range.startContainer, range.startOffset);
        const to = this.offsetOfNode(range.endContainer, range.endOffset);
        this.session.deleteRange(Math.min(from, to), Math.max(from, to));
        this.setCaret(Math.min(from, to));
      }
    }
    this.render();
  }

  private format(flag: number): void {
    const selection = document.getSelection();
    if (selection === null || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const from = this.offsetOfNode(range.startContainer, range.startOffset);
    const to = this.offsetOfNode(range.endContainer, range.endOffset);
    if (from === to) return;
    const has = (this.session.doc.render().runs.find((run) => run.text.length > 0 && (run.format & flag) !== 0) !== undefined);
    this.session.formatRange(Math.min(from, to), Math.max(from, to), has ? 0 : flag, has ? flag : 0);
    this.render();
  }

  private offsetOfNode(node: Node, offset: number): number {
    const walker = document.createTreeWalker(this.editor, NodeFilter.SHOW_TEXT);
    let count = 0;
    let current = walker.nextNode();
    while (current !== null) {
      if (current === node) return count + offset;
      count += current.textContent?.length ?? 0;
      current = walker.nextNode();
    }
    return count;
  }

  private pushCursor(): void {
    const offset = selectionOffset(this.editor);
    this.session.updatePresence({ name: this.name, color: this.color, cursor: offset, anchor: offset });
  }

  refresh(): void {
    this.render();
  }

  private render(): void {
    this.rendering = true;
    const caret = selectionOffset(this.editor);
    const rendered = this.session.doc.render();
    clear(this.editor);
    for (const run of rendered.runs) {
      const span = el('span', 'run');
      span.textContent = run.text;
      if ((run.format & BOLD) !== 0) span.classList.add('b');
      if ((run.format & ITALIC) !== 0) span.classList.add('i');
      if ((run.format & UNDERLINE) !== 0) span.classList.add('u');
      this.editor.append(span);
    }
    if (rendered.runs.length === 0) this.editor.append(el('span', 'placeholder', 'start typing'));
    this.rendering = false;
    setCaret(this.editor, Math.min(caret, rendered.text.length));
    this.renderPresenceCursors();
    this.setStatus(this.session.online ? (this.online ? 'live' : 'offline') : 'offline');
  }

  private renderPresenceCursors(): void {
    this.root.querySelectorAll('.remote-cursor').forEach((node) => node.remove());
    const box = this.root.querySelector('.overlay');
    if (box === null) return;
    for (const entry of this.session.doc.presence(Date.now())) {
      if (entry.agent === this.session.agent) continue;
      const rect = rectAtOffset(this.editor, Math.min(entry.cursor, this.session.doc.text().length));
      if (rect === null) continue;
      const marker = el('div', 'remote-cursor');
      marker.style.left = `${rect.left - this.editor.getBoundingClientRect().left}px`;
      marker.style.top = `${rect.top - this.editor.getBoundingClientRect().top}px`;
      marker.style.borderColor = entry.color;
      const label = el('span', 'cursor-label', entry.name);
      label.style.background = entry.color;
      marker.append(label);
      box.append(marker);
    }
  }

  private renderPeers(peers: Array<{ peer: string; name: string; relay: boolean }>): void {
    clear(this.presenceBox);
    const self = el('span', 'chip self', this.name);
    this.presenceBox.append(self);
    for (const peer of peers) {
      const chip = el('span', peer.relay ? 'chip relay' : 'chip', peer.name + (peer.relay ? ' (relay)' : ''));
      this.presenceBox.append(chip);
    }
  }

  private async toggleHistory(): Promise<void> {
    this.diffBox.classList.add('hidden');
    this.historyBox.parentElement?.classList.toggle('open');
    await this.renderHistory();
  }

  private async renderHistory(): Promise<void> {
    const snapshots = await this.history.list();
    clear(this.historyBox);
    if (snapshots.length === 0) {
      this.historyBox.append(el('div', 'empty', 'no snapshots yet'));
      return;
    }
    for (const snapshot of snapshots) {
      const row = el('div', 'snapshot');
      const meta = el('div', 'snapshot-meta');
      meta.append(
        el('span', 'snapshot-label', snapshot.label),
        el('span', 'snapshot-time', new Date(snapshot.ts).toISOString().slice(11, 19)),
        el('span', 'snapshot-size', `${snapshot.chars} chars`),
      );
      const restore = this.button('restore', 'mini', () => {
        void this.session.restore(snapshot.id).then(() => this.render());
      });
      const diff = this.button('diff', 'mini', () => void this.showDiff(snapshot));
      row.append(meta, restore, diff);
      this.historyBox.append(row);
    }
  }

  private async showDiff(snapshot: SnapshotMeta): Promise<void> {
    const restored = await this.history.restore(snapshot.id, this.session.agent);
    const segments = diffText(restored.text(), this.session.doc.text());
    clear(this.diffBox);
    this.diffBox.classList.remove('hidden');
    this.diffBox.append(el('div', 'diff-head', `diff ${snapshot.label} -> current`));
    for (const segment of segments) {
      const row = el('span', segment.type === 'add' ? 'add' : segment.type === 'del' ? 'del' : 'same', segment.text);
      this.diffBox.append(row);
    }
  }

  private openShare(): void {
    this.shareInput.value = buildShareUrl(location.origin, this.room, this.key);
    this.modal.classList.remove('hidden');
    this.shareInput.select();
  }

  private setOnline(value: boolean): void {
    this.online = value;
    this.session.online = value;
    this.statusBox.textContent = value ? 'online' : 'offline';
    this.statusBox.className = `status ${value ? 'on' : 'off'}`;
  }

  private setStatus(text: string): void {
    this.statusBox.textContent = text;
    this.statusBox.className = `status ${this.online ? 'on' : 'off'}`;
  }

  private setCaret(offset: number): void {
    requestAnimationFrame(() => setCaret(this.editor, offset));
  }

  private loadAgent(): string {
    const key = 'meshpad-agent';
    const stored = localStorage.getItem(key);
    if (stored !== null && stored !== '') return stored;
    const agent = newAgent();
    localStorage.setItem(key, agent);
    return agent;
  }
}

export async function start(root: HTMLElement): Promise<void> {
  const parts = parseShareUrl(location.href);
  const room = parts.room === '' ? (localStorage.getItem('meshpad-room') ?? 'lobby') : parts.room;
  const storedName = localStorage.getItem('meshpad-name') ?? '';
  const name = storedName === '' ? `peer-${Math.floor(Math.random() * 1000)}` : storedName;
  const color = COLORS[Math.floor(Math.random() * COLORS.length)] ?? '#3c7fc6';
  let key: Uint8Array;
  if (parts.key !== null) {
    key = parts.key;
  } else if (parts.kdf !== null) {
    const params = decodeKdfParams(parts.kdf);
    const passphrase = window.prompt('this room uses a passphrase. enter it to derive the key:');
    if (passphrase === null) throw new Error('passphrase required');
    key = await deriveKey(passphrase, params);
  } else {
    key = randomBytes(32);
    history.replaceState(null, '', buildShareUrl(location.origin, room, key));
  }
  localStorage.setItem('meshpad-room', room);
  const app = new EditorApp({ root, signalUrl: `${location.origin.replace(/^http/, 'ws')}/signal`, room, key, name, color });
  await app.mount();
}
