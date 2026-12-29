import assert from 'node:assert/strict';
import { NetGame } from '../src/net/client.ts';
import type { ServerMessage, Snapshot } from '../src/net/protocol.ts';
import type { Guest, Room } from '../src/server/room.ts';
import { TICK } from '../src/sim/rules.ts';
import { IDLE } from '../src/sim/world.ts';
import type { Command, Player } from '../src/sim/world.ts';

/** A client joined to a room over a pretend network: `lag` ms each way plus up to `jitter`, always in order. */
export class Link {
  room: Room; guest: Guest; net = new NetGame(); now = 0; worst = 0;
  events: { type: string; by: number }[] = [];
  bytes = 0; snapshots = 0; raw: Snapshot[] = [];
  private down: { at: number; m: ServerMessage }[] = []; private up: { at: number; data: unknown[] }[] = [];
  private lag: number; private jitter: number; private n = 1; private owed = 0;
  constructor(room: Room, lag: number, jitter = 0, agent = 0) {
    this.room = room; this.lag = lag; this.jitter = jitter;
    this.guest = room.join('Tester', agent, (m) => this.down.push({ at: this.when(this.down), m: JSON.parse(JSON.stringify(m)) }))!;
  }
  private when(q: { at: number }[]): number {
    this.n = (this.n * 16807) % 2147483647;
    return Math.max(q.at(-1)?.at ?? 0, this.now + this.lag + (this.n / 2147483647) * this.jitter);
  }
  get body(): Player { return this.room.world.players[this.guest.seat]; }
  /** One tick of real time: the server runs once, the client draws a frame and runs its own ticks. */
  frame(cmd: Partial<Command> | ((net: NetGame) => Partial<Command>) = {}, commands = 1): void {
    this.now += TICK * 1000;
    while (this.up[0]?.at <= this.now) { const d = this.up.shift()!.data; assert.ok(this.room.receive(this.guest, d[0], d.slice(1))); }
    this.room.tick();
    while (this.down[0]?.at <= this.now) {
      const m = this.down.shift()!.m;
      if (m.t !== 's') continue;
      this.raw.push(m); this.bytes += JSON.stringify(m).length; this.snapshots++;
      const first = !this.net.ready, r = this.net.receive(m, this.now);
      if (!first) this.worst = Math.max(this.worst, Math.hypot(r.moved.x, r.moved.z));
      this.events.push(...r.events);
    }
    if (!this.net.ready) return;
    this.events.push(...this.net.place(this.now, TICK));
    this.owed += this.net.pace * commands;
    while (this.owed >= 1) {
      this.owed--;
      const c = typeof cmd === 'function' ? cmd(this.net) : cmd;
      const t = this.net.tick({ ...IDLE, ...c }, this.now);
      this.up.push({ at: this.when(this.up), data: [t.seq, t.row] });
    }
  }
}
