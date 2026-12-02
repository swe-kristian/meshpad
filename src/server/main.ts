/*
 * Copyright (c) 2026 Kristian Raymund A. Espedido
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoomManager, RoomStore } from './signaling.js';
import { randomBytes } from '../util/bytes.js';

export interface ServerOptions {
  port?: number;
  host?: string;
  staticDir?: string;
  dataFile?: string | null;
  log?: (message: string) => void;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

export function createApp(options: ServerOptions = {}): {
  server: ReturnType<typeof createServer>;
  rooms: RoomManager;
  wss: WebSocketServer;
  close: () => Promise<void>;
} {
  const staticDir = options.staticDir ?? join(process.cwd(), 'dist', 'static');
  const log = options.log ?? ((message: string) => console.log(message));
  const rooms = new RoomManager(new RoomStore(options.dataFile === undefined ? join(process.cwd(), 'data', 'rooms.json') : options.dataFile));
  const wss = new WebSocketServer({ noServer: true });
  let peersConnected = 0;

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void handleHttp(req, res, staticDir, rooms, () => peersConnected);
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/signal') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      peersConnected++;
      wss.emit('connection', ws, req);
      ws.on('close', () => {
        peersConnected--;
      });
    });
  });

  wss.on('connection', (socket: WebSocket) => {
    rooms.handleSocket(socket, () => undefined);
    socket.on('error', () => {
      socket.close();
    });
  });

  const close = async (): Promise<void> => {
    await rooms.close();
    for (const client of wss.clients) client.close();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  void rooms.load().catch((error: unknown) => {
    log(`room store load failed: ${error instanceof Error ? error.message : String(error)}`);
  });

  return { server, rooms, wss, close };
}

async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  staticDir: string,
  rooms: RoomManager,
  peers: () => number,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/healthz') {
    send(res, 200, 'application/json', JSON.stringify({ status: 'ok', rooms: rooms.roomsList(), peers: peers(), uptime: process.uptime() }));
    return;
  }
  if (url.pathname === '/api/rooms') {
    send(res, 200, 'application/json', JSON.stringify({ rooms: rooms.roomsList() }));
    return;
  }
  if (url.pathname.startsWith('/r/')) {
    await serveFile(join(staticDir, 'index.html'), res);
    return;
  }
  const target = normalize(join(staticDir, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!target.startsWith(staticDir)) {
    send(res, 403, 'text/plain', 'forbidden');
    return;
  }
  await serveFile(target, res);
}

async function serveFile(path: string, res: ServerResponse): Promise<void> {
  try {
    const body = await readFile(path);
    send(res, 200, MIME[extname(path)] ?? 'application/octet-stream', body);
  } catch {
    send(res, 404, 'text/plain; charset=utf-8', 'not found');
  }
}

function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

export function newPeerId(): string {
  return randomBytes(6).reduce((out, byte) => out + byte.toString(16).padStart(2, '0'), '');
}

export async function main(port = Number(process.env.PORT ?? 8787)): Promise<void> {
  const app = createApp({ port, log: (message) => console.log(message) });
  app.server.listen(port, () => {
    console.log(`meshpad listening on http://localhost:${port}`);
  });
  const shutdown = (): void => {
    void app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
