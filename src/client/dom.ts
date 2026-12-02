/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== '') node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

export function clear(node: HTMLElement): void {
  while (node.firstChild !== null) node.removeChild(node.firstChild);
}

export function textOffset(root: HTMLElement, node: Node, offset: number): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let count = 0;
  let current = walker.nextNode();
  while (current !== null) {
    if (current === node) return count + offset;
    count += current.textContent?.length ?? 0;
    current = walker.nextNode();
  }
  return count;
}

export function selectionOffset(root: HTMLElement): number {
  const selection = document.getSelection();
  if (selection === null || selection.rangeCount === 0) return 0;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return 0;
  return textOffset(root, range.startContainer, range.startOffset);
}

export function setCaret(root: HTMLElement, offset: number): void {
  const range = rangeAtOffset(root, offset);
  if (range === null) return;
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

export function rangeAtOffset(root: HTMLElement, offset: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let count = 0;
  let current = walker.nextNode();
  while (current !== null) {
    const length = current.textContent?.length ?? 0;
    if (count + length >= offset) {
      const range = document.createRange();
      range.setStart(current, Math.max(0, Math.min(offset - count, length)));
      range.collapse(true);
      return range;
    }
    count += length;
    current = walker.nextNode();
  }
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  return range;
}

export function rectAtOffset(root: HTMLElement, offset: number): DOMRect | null {
  const range = rangeAtOffset(root, offset);
  if (range === null) return null;
  const rects = range.getClientRects();
  if (rects.length === 0) return root.getBoundingClientRect();
  return rects[0] as DOMRect;
}
