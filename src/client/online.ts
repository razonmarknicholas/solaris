// The connection to a game server: joining, sending, and trying again when it drops.
import { PROTOCOL } from '../net/protocol.ts';
import type { CommandRow, ServerMessage, Snapshot } from '../net/protocol.ts';

const KEY = 'solaris.seat', TRIES = 6;
const saved = (): string => { try { return sessionStorage.getItem(KEY) ?? ''; } catch { return ''; } };
const save = (t: string): void => { try { sessionStorage.setItem(KEY, t); } catch { /* only costs the way back after a reload */ } };

/** Whether this page came from a game server. Opened as a file or elsewhere, the game is offline only. */
export async function serverHere(): Promise<{ players: number } | null> {
  if (!location.protocol.startsWith('http')) return null;
  try {
    const r = await fetch('status', { signal: AbortSignal.timeout(20000) });
    const s = r.ok ? await r.json() as { solaris?: number; players?: number } : {};
    return s.solaris === PROTOCOL ? { players: s.players ?? 0 } : null;
  } catch { return null; }
}

export interface Handlers {
  /** Called for every new connection, including after a drop, since the server then starts afresh. */
  joined: (room: string) => void;
  snapshot: (s: Snapshot) => void;
  waiting: (line: string) => void;
  failed: (line: string) => void;
}

export class Online {
  private ws: WebSocket | null = null;
  private done = false; private tries = 0; private token = '';
  private name: string; private agent: number; private room: string; private on: Handlers;

  /** `room` is '' for any open game, 'NEW' for a private one, or a code. */
  constructor(name: string, agent: number, room: string, on: Handlers) {
    this.name = name; this.agent = agent; this.room = room; this.on = on;
    if (!room) this.token = saved();
    this.dial();
  }

  private dial(): void {
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', v: PROTOCOL, name: this.name, agent: this.agent, room: this.room, token: this.token }));
    ws.onmessage = (e) => {
      if (this.done || ws !== this.ws) return;
      const m = JSON.parse(String(e.data)) as ServerMessage;
      if (m.t === 's') this.on.snapshot(m);
      else if (m.t === 'hi') { this.tries = 0; this.token = m.token; this.room = m.room; save(m.token); this.on.joined(m.room); }
      else { this.done = true; save(''); ws.close(); this.on.failed(m.why); }
    };
    ws.onclose = () => {
      if (this.done || ws !== this.ws) return;
      if (++this.tries > TRIES) { this.done = true; this.on.failed('The connection to the server was lost'); return; }
      this.on.waiting(this.token ? 'Connection lost, trying again' : 'Connecting');
      setTimeout(() => { if (!this.done) this.dial(); }, 400 * this.tries);
    };
  }

  /** `first` is the number of the first command. */
  send(first: number, rows: CommandRow[]): void {
    if (this.ws?.readyState === WebSocket.OPEN && rows.length) this.ws.send(JSON.stringify([first, ...rows]));
  }
  leave(): void { this.done = true; save(''); this.ws?.close(); }
}
