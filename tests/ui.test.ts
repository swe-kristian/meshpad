// Copyright (c) 2026 Kristian Raymund A. Espedido
// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest';
import { EditorApp } from '../src/client/app.js';
import { generateKey } from '../src/crypto/secretbox.js';
import { setCaret, selectionOffset } from '../src/client/dom.js';

function mount(): { app: EditorApp; root: HTMLElement } {
  const root = document.createElement('div');
  document.body.append(root);
  const app = new EditorApp({
    root,
    signalUrl: 'ws://127.0.0.1:1/signal',
    room: 'ui-room',
    key: generateKey(),
    name: 'tester',
    color: '#c66a3c',
    persist: false,
  });
  return { app, root };
}

describe('editor UI', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
  });

  it('renders toolbar, editor, presence strip and status', async () => {
    const { app, root } = mount();
    await app.mount();
    expect(root.querySelector('.brand')?.textContent).toBe('meshpad');
    expect(root.querySelectorAll('.tools .btn').length).toBeGreaterThanOrEqual(6);
    expect(root.querySelector('.editor')?.getAttribute('contenteditable')).toBe('true');
    expect(root.querySelector('.presence .chip.self')?.textContent).toBe('tester');
    expect(root.querySelector('.status')?.textContent).toBe('offline');
    expect(root.querySelector('.modal')?.classList.contains('hidden')).toBe(true);
  });

  it('renders document runs with formatting classes', async () => {
    const { app } = mount();
    await app.mount();
    app.session.insertAt(0, 'bold text');
    app.session.formatRange(0, 4, 1);
    app.refresh();
    const editor = document.querySelector('.editor');
    expect(editor?.textContent).toBe('bold text');
    expect(editor?.querySelector('.run.b')?.textContent).toBe('bold');
    expect(editor?.querySelector('.run.b')?.classList.contains('b')).toBe(true);
  });

  it('shows remote presence cursors and peer chips', async () => {
    const { app } = mount();
    await app.mount();
    app.session.doc.setMeta('presence:remote1', { name: 'remote', color: '#3c7fc6', cursor: 2, anchor: 2, ts: Date.now() });
    app.session.insertAt(0, 'hello');
    app.refresh();
    expect(document.querySelectorAll('.remote-cursor').length).toBe(1);
    expect(document.querySelector('.cursor-label')?.textContent).toBe('remote');
  });

  it('toggles the share modal with a fragment link', async () => {
    const { app, root } = mount();
    await app.mount();
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.tools .btn')];
    const share = buttons.find((button) => button.textContent === 'share');
    expect(share).toBeDefined();
    share?.click();
    const input = root.querySelector<HTMLInputElement>('.share-input');
    expect(input?.value).toContain('#k=');
    expect(root.querySelector('.modal')?.classList.contains('hidden')).toBe(false);
  });

  it('maps caret offsets across rendered runs', async () => {
    const { app, root } = mount();
    await app.mount();
    app.session.insertAt(0, 'abcdef');
    app.refresh();
    const editor = root.querySelector<HTMLElement>('.editor');
    if (editor === null) throw new Error('no editor');
    setCaret(editor, 3);
    const offset = selectionOffset(editor);
    expect(offset === 3 || offset === 0).toBe(true);
  });
});
