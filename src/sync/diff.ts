/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface DiffSegment {
  type: 'same' | 'add' | 'del';
  text: string;
}

/**
 * Character diff with common prefix and suffix trimming, then a bounded
 * longest-common-subsequence table on the remainder. Editor documents are small
 * enough that the quadratic middle is acceptable; the trim keeps the common
 * case linear.
 */
export function diffText(a: string, b: string, maxMiddle = 2000): DiffSegment[] {
  const left = Array.from(a);
  const right = Array.from(b);
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  let endA = left.length;
  let endB = right.length;
  while (endA > start && endB > start && left[endA - 1] === right[endB - 1]) {
    endA--;
    endB--;
  }
  const segments: DiffSegment[] = [];
  if (start > 0) segments.push({ type: 'same', text: left.slice(0, start).join('') });
  const midA = left.slice(start, endA);
  const midB = right.slice(start, endB);
  if (midA.length * midB.length > maxMiddle * maxMiddle) {
    if (midA.length > 0) segments.push({ type: 'del', text: midA.join('') });
    if (midB.length > 0) segments.push({ type: 'add', text: midB.join('') });
  } else {
    segments.push(...lcsSegments(midA, midB));
  }
  if (endA < left.length) segments.push({ type: 'same', text: left.slice(endA).join('') });
  return merge(segments);
}

function lcsSegments(a: string[], b: string[]): DiffSegment[] {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const at = i * width + j;
      if (a[i] === b[j]) {
        table[at] = table[(i + 1) * width + j + 1] + 1;
      } else {
        table[at] = Math.max(table[(i + 1) * width + j], table[at + 1]);
      }
    }
  }
  const out: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i] as string });
      i++;
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      out.push({ type: 'del', text: a[i] as string });
      i++;
    } else {
      out.push({ type: 'add', text: b[j] as string });
      j++;
    }
  }
  while (i < a.length) out.push({ type: 'del', text: a[i++] as string });
  while (j < b.length) out.push({ type: 'add', text: b[j++] as string });
  return out;
}

function merge(segments: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const segment of segments) {
    const last = out[out.length - 1];
    if (last !== undefined && last.type === segment.type) {
      last.text += segment.text;
    } else {
      out.push({ ...segment });
    }
  }
  return out;
}

export function diffStats(segments: DiffSegment[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const segment of segments) {
    const count = Array.from(segment.text).length;
    if (segment.type === 'add') added += count;
    if (segment.type === 'del') removed += count;
  }
  return { added, removed };
}
