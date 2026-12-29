// Sockets, rooms and the clock. The game itself is in room.ts and src/sim.
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { TICK } from '../sim/rules.ts';
import { PROTOCOL, cleanName } from '../net/protocol.ts';
import type { ServerMessage } from '../net/protocol.ts';
import { Room } from './room.ts';
import type { Guest } from './room.ts';

export interface Options {
  port: number;
  /** Extra delay each way in ms, to feel a bad connection on one computer. */
  lag?: number;
  maxRooms?: number;
  /** Websites allowed to connect. Empty means the page this server serves, and apps without an origin. */
  origins?: string[];
  /** Set when a hosting proxy sits in front, so players are told apart by the address it reports. */
  proxy?: boolean;
}
/** A client sends at most one message a frame; this leaves room for 240 Hz screens. */
const MESSAGES_PER_SECOND = 300, MAX_BYTES = 4096, PER_ADDRESS = 12;

export async function startServer(o: Options): Promise<{ port: number; rooms: Map<string, Room>; load: () => number; close: () => Promise<void> }> {
  const rooms = new Map<string, Room>(), maxRooms = o.maxRooms ?? 20, lag = o.lag ?? 0;
  let busy = 0;

  const http = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    res.setHeader('x-content-type-options', 'nosniff');
    if (path === '/status') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ solaris: PROTOCOL, players: [...rooms.values()].reduce((n, r) => n + r.people, 0) }));
      return;
    }
    if (path !== '/') { res.statusCode = 404; res.end('Not found'); return; }
    try {
      const page = await readFile(new URL('../../dist/index.html', import.meta.url));
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(page);
    } catch { res.statusCode = 503; res.end('Run "npm run build" first'); }
  });

  const addresses = new Map<string, number>();
  const wss = new WebSocketServer({
    server: http, path: '/play', maxPayload: MAX_BYTES,
    verifyClient: ({ origin, req }: { origin?: string; req: { headers: { host?: string } } }) => {
      if (!origin) return true;
      try { return new URL(origin).host === req.headers.host || !!o.origins?.includes(origin); } catch { return false; }
    },
  });
  wss.on('connection', (ws, req) => {
    const told = o.proxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() : '';
    const from = told || req.socket.remoteAddress || '?', n = (addresses.get(from) ?? 0) + 1;
    addresses.set(from, n);
    ws.on('close', () => { const left = addresses.get(from)! - 1; if (left) addresses.set(from, left); else addresses.delete(from); });
    ws.on('error', () => ws.terminate());
    if (n > PER_ADDRESS) { ws.close(1013); return; }
    talk(ws);
  });

  function talk(ws: WebSocket): void {
    let room: Room | null = null, guest: Guest | null = null, count = 0, second = 0;
    const later = lag ? (f: () => void) => void setTimeout(f, lag) : (f: () => void) => f();
    const send = (m: ServerMessage) => {
      const s = JSON.stringify(m);
      later(() => {
        if (ws.readyState !== ws.OPEN) return;
        // Deltas cannot be skipped, so a client that cannot keep up has to start over.
        if (ws.bufferedAmount > 256 * 1024) ws.terminate(); else ws.send(s);
      });
    };
    const refuse = (why: string) => { send({ t: 'no', why }); later(() => ws.close()); };
    const patience = setTimeout(() => { if (!guest) ws.close(); }, 8000);

    ws.on('message', (data, binary) => later(() => {
      const now = Math.floor(performance.now() / 1000);
      if (now !== second) { second = now; count = 0; }
      if (++count > MESSAGES_PER_SECOND || binary) { ws.close(1008); return; }
      let m: unknown;
      try { m = JSON.parse(String(data)); } catch { ws.close(1008); return; }
      if (Array.isArray(m)) {
        if (room && guest && guest.send === send && !room.receive(guest, m[0], m.slice(1))) ws.close(1008);
        return;
      }
      const j = m as Record<string, unknown> | null;
      if (guest || !j || j.t !== 'join') { ws.close(1008); return; }
      if (j.v !== PROTOCOL) { refuse('The game was updated. Reload the page'); return; }
      const code = typeof j.room === 'string' ? j.room.toUpperCase() : '', name = cleanName(j.name), agent = Number.isInteger(j.agent) ? j.agent as number : 0;
      if (typeof j.token === 'string' && j.token) for (const r of rooms.values()) if ((guest = r.rejoin(j.token, send))) { room = r; break; }
      if (!guest) {
        room = code === '' ? [...rooms.values()].find((r) => r.open && !r.full) ?? create(true) : code === 'NEW' ? create(false) : rooms.get(code) ?? null;
        if (!room) { refuse(code && code !== 'NEW' ? 'No game with that code' : 'All servers are full, try again soon'); return; }
        guest = room.join(name, agent, send);
        if (!guest) { refuse('That game is full'); return; }
      }
      send({ t: 'hi', room: room!.code, token: guest.token });
    }));
    ws.on('close', () => { clearTimeout(patience); if (room && guest && guest.send === send) room.drop(guest); });
  }

  function create(open: boolean): Room | null {
    if (rooms.size >= maxRooms) return null;
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, which read as numbers
    let code: string;
    do code = Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join(''); while (rooms.has(code));
    const r = new Room(code, open);
    rooms.set(code, r);
    return r;
  }

  // Timers drift, so run however many ticks the real clock says are due.
  let due = performance.now(), windowStart = due, used = 0;
  const clock = setInterval(() => {
    const now = performance.now();
    if (now - due > 500) due = now - 500; // after a long stall, do not try to catch up on everything
    while (due <= now) {
      due += TICK * 1000;
      for (const [code, r] of rooms) {
        try { r.tick(); } catch (e) { console.error(`room ${code} stopped`, e); for (const g of r.guests) g.send?.({ t: 'no', why: 'This game had a problem and was closed' }); rooms.delete(code); continue; }
        if (r.people === 0 && r.guests.every((g) => g.quiet > 64 * 20)) rooms.delete(code);
      }
    }
    used += performance.now() - now;
    if (now - windowStart > 2000) { busy = used / (now - windowStart); used = 0; windowStart = now; }
  }, 5);

  await new Promise<void>((ok, bad) => { http.once('error', bad); http.listen(o.port, ok); });
  return {
    port: (http.address() as AddressInfo).port, rooms, load: () => busy,
    close: () => new Promise((ok) => { clearInterval(clock); for (const c of wss.clients) c.terminate(); wss.close(); http.close(() => ok()); http.closeAllConnections(); }),
  };
}
