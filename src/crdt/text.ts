/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compareIds, idKey, type OpId } from './ids.js';

export const BOLD = 1;
export const ITALIC = 2;
export const UNDERLINE = 4;
export const ALL_FORMATS = [BOLD, ITALIC, UNDERLINE];

export interface FormatSpan {
  id: OpId;
  from: OpId;
  to: OpId;
  set: number;
  clear: number;
}

export interface TextNode {
  id: OpId;
  ch: string;
  deleted: boolean;
  parent: TextNode | null;
  children: TextNode[];
}

export interface RenderRun {
  text: string;
  format: number;
}

export interface RenderedText {
  text: string;
  runs: RenderRun[];
  liveCount: number;
  tombstones: number;
}

function makeNode(id: OpId, ch: string, parent: TextNode | null): TextNode {
  return { id, ch, deleted: false, parent, children: [] };
}

export class TextTree {
  readonly root: TextNode = makeNode({ agent: '', seq: -1 }, '', null);
  readonly nodes = new Map<string, TextNode>();
  readonly spans: FormatSpan[] = [];

  constructor() {
    this.nodes.set('', this.root);
  }

  has(id: OpId): boolean {
    return this.nodes.has(idKey(id));
  }

  get(id: OpId): TextNode | undefined {
    return this.nodes.get(idKey(id));
  }

  insert(id: OpId, ch: string, origin: OpId | null): TextNode | null {
    const key = idKey(id);
    const existing = this.nodes.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const parent = origin === null ? this.root : this.nodes.get(idKey(origin));
    if (parent === undefined) {
      return null;
    }
    const node = makeNode(id, ch, parent);
    const at = insertionIndex(parent.children, id);
    parent.children.splice(at, 0, node);
    this.nodes.set(key, node);
    return node;
  }

  delete(id: OpId): boolean {
    const node = this.nodes.get(idKey(id));
    if (node === undefined || node === this.root || node.deleted) {
      return false;
    }
    node.deleted = true;
    return true;
  }

  addSpan(span: FormatSpan): void {
    this.spans.push(span);
  }

  /**
   * Preorder walk. Children are stored ascending by op id and pushed onto the
   * stack in storage order, so the largest id among siblings is visited first.
   * That is the RGA rule: a newer insert at the same origin sits closest to it.
   */
  walk(visit: (node: TextNode) => void): void {
    const stack: TextNode[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop() as TextNode;
      visit(node);
      for (const child of node.children) {
        stack.push(child);
      }
    }
  }

  order(): TextNode[] {
    const out: TextNode[] = [];
    this.walk((node) => {
      if (node !== this.root) out.push(node);
    });
    return out;
  }

  live(): TextNode[] {
    return this.order().filter((node) => !node.deleted);
  }

  nodeAt(index: number): TextNode | null {
    if (index < 0) return null;
    let seen = -1;
    let found: TextNode | null = null;
    this.walk((node) => {
      if (found !== null || node === this.root) return;
      seen++;
      if (seen === index) found = node;
    });
    return found;
  }

  indexOf(id: OpId): number {
    let index = -1;
    let found = -1;
    this.walk((node) => {
      if (node === this.root) return;
      index++;
      if (found < 0 && idKey(node.id) === idKey(id)) found = index;
    });
    return found;
  }

  render(): RenderedText {
    const order = this.order();
    const position = new Map<string, number>();
    for (let i = 0; i < order.length; i++) {
      const node = order[i];
      if (node === undefined) continue;
      position.set(idKey(node.id), i);
    }
    const ranges: Array<{ span: FormatSpan; start: number; end: number } | null> = this.spans.map((span) => {
      const from = position.get(idKey(span.from));
      const to = position.get(idKey(span.to));
      if (from === undefined || to === undefined) return null;
      return { span, start: Math.min(from, to), end: Math.max(from, to) };
    });
    const runs: RenderRun[] = [];
    const chars: string[] = [];
    let liveCount = 0;
    let tombstones = 0;
    for (let i = 0; i < order.length; i++) {
      const node = order[i];
      if (node === undefined) continue;
      if (node.deleted) {
        tombstones++;
        continue;
      }
      const format = this.formatAt(i, ranges);
      const last = runs[runs.length - 1];
      if (last !== undefined && last.format === format) {
        last.text += node.ch;
      } else {
        runs.push({ text: node.ch, format });
      }
      chars.push(node.ch);
      liveCount++;
    }
    return { text: chars.join(''), runs, liveCount, tombstones };
  }

  private formatAt(index: number, ranges: Array<{ span: FormatSpan; start: number; end: number } | null>): number {
    let format = 0;
    for (const flag of ALL_FORMATS) {
      let winner: OpId | null = null;
      let set = false;
      for (const range of ranges) {
        if (range === null || index < range.start || index > range.end) continue;
        const span = range.span;
        if ((span.set & flag) === 0 && (span.clear & flag) === 0) continue;
        if (winner === null || compareIds(span.id, winner) > 0) {
          winner = span.id;
          set = (span.set & flag) !== 0;
        }
      }
      if (set) format |= flag;
    }
    return format;
  }

  detach(node: TextNode): void {
    const parent = node.parent;
    if (parent !== null) {
      const at = parent.children.indexOf(node);
      if (at >= 0) parent.children.splice(at, 1);
    }
    node.parent = null;
    this.nodes.delete(idKey(node.id));
    for (const child of node.children) {
      this.detach(child);
    }
  }
}

function insertionIndex(children: TextNode[], id: OpId): number {
  let low = 0;
  let high = children.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const child = children[mid];
    if (child !== undefined && compareIds(child.id, id) < 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}
