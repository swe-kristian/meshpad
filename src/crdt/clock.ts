/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compareIds, type AgentId, type OpId } from './ids.js';

export type VectorClock = Record<AgentId, number>;

export function emptyClock(): VectorClock {
  return {};
}

export function tick(clock: VectorClock, agent: AgentId): number {
  const next = (clock[agent] ?? 0) + 1;
  clock[agent] = next;
  return next;
}

export function mergeClocks(a: VectorClock, b: VectorClock): VectorClock {
  const out: VectorClock = { ...a };
  for (const [agent, seq] of Object.entries(b)) {
    if (seq > (out[agent] ?? 0)) {
      out[agent] = seq;
    }
  }
  return out;
}

export function clockCovers(clock: VectorClock, needed: VectorClock): boolean {
  for (const [agent, seq] of Object.entries(needed)) {
    if ((clock[agent] ?? 0) < seq) {
      return false;
    }
  }
  return true;
}

export function cloneClock(clock: VectorClock): VectorClock {
  return { ...clock };
}

export function compareClocks(a: VectorClock, b: VectorClock): number {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let greater = false;
  let less = false;
  for (const key of keys) {
    const av = a[key] ?? 0;
    const bv = b[key] ?? 0;
    if (av > bv) greater = true;
    if (av < bv) less = true;
  }
  if (greater && less) return 0;
  return greater ? 1 : less ? -1 : 0;
}

export function describeId(id: OpId): string {
  return `${id.agent}#${id.seq}`;
}

export function newer(a: OpId, b: OpId): OpId {
  return compareIds(a, b) > 0 ? a : b;
}
