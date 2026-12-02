/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type AgentId = string;

export interface OpId {
  agent: AgentId;
  seq: number;
}

export const NULL_ID: OpId = { agent: '', seq: -1 };

export function compareIds(a: OpId, b: OpId): number {
  if (a.agent === b.agent) {
    return a.seq - b.seq;
  }
  return a.agent < b.agent ? -1 : 1;
}

export function maxId(a: OpId, b: OpId): OpId {
  return compareIds(a, b) >= 0 ? a : b;
}

export function idKey(id: OpId | null): string {
  if (id === null) {
    return '';
  }
  return id.agent + ':' + id.seq;
}

export function sameId(a: OpId | null, b: OpId | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.agent === b.agent && a.seq === b.seq;
}
