/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { start } from './app.js';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('missing #app root');
}

void start(root);
