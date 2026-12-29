// One match and the people in it. Knows nothing about sockets, so tests can drive it directly.
import { randomBytes } from 'node:crypto';
import { APHELION } from '../sim/map.ts';
import { MATCH } from '../sim/rules.ts';
import { AGENTS } from '../sim/agents.ts';
import { createMatch, leaveSeat, takeSeat } from '../sim/match.ts';
import { IDLE, step } from '../sim/world.ts';
import type { Command, GameEvent, Ghost, World } from '../sim/world.ts';
import { SNAPSHOT_EVERY, unpackCommand } from '../net/protocol.ts';
import type { ServerMessage } from '../net/protocol.ts';
import { TeamSight } from './sight.ts';
import { View } from './view.ts';

/** Oldest moment a shot may be judged at, in ticks: a quarter of a second. Beyond that the shooter has to lead. */
export const MAX_REWIND = 16;
/** Late commands a player may catch up on, in ticks. This is what stops a sped-up client from moving faster. */
const CREDIT = 12;
const MAX_QUEUE = 32, AWAY = 64 * 45, SEAT_KEPT = 64 * 120, NEXT_MATCH = 64 * 12;

export interface Guest {
  readonly token: string;
  seat: number; name: string; agent: number;
  send: ((m: ServerMessage) => void) | null;
  view: View;
  queue: { seq: number; cmd: Command }[];
  /** Highest command number received, and the last one run. */
  got: number; ack: number;
  credit: number;
  /** Ticks in a row without a command to run. */
  late: number;
  /** Ticks since a command arrived, or since leaving. */
  quiet: number;
}

export class Room {
  readonly code: string;
  readonly open: boolean;
  world: World;
  readonly guests: Guest[] = [];
  private sight = new TeamSight();
  private events: (GameEvent & { tick: number })[] = [];
  private history: Ghost[][] = [];
  private over = 0;
  private skill: number;

  constructor(code: string, open: boolean, skill = 1) {
    this.code = code; this.open = open; this.skill = skill;
    this.world = this.fresh();
  }
  private fresh(): World { return createMatch(APHELION, { seed: randomBytes(4).readUInt32LE(), skill: this.skill, humans: 0 }); }

  get people(): number { return this.guests.filter((g) => g.send).length; }
  get full(): boolean { return this.guests.length >= MATCH.teamSize * 2; }

  join(name: string, agent: number, send: (m: ServerMessage) => void): Guest | null {
    if (this.full) return null;
    const taken = new Set(this.guests.map((g) => g.seat)), count = (t: number) => this.guests.filter((g) => this.world.players[g.seat].team === t).length;
    const team = count(0) <= count(1) ? 0 : 1;
    const seat = this.world.players.find((p) => !taken.has(p.id) && p.team === team)!.id;
    const g: Guest = { token: randomBytes(16).toString('hex'), seat, name, agent: AGENTS[agent] ? agent : 0, send, view: new View(seat), queue: [], got: 0, ack: 0, credit: 0, late: 0, quiet: 0 };
    this.guests.push(g);
    takeSeat(this.world, seat, g.name, g.agent);
    return g;
  }

  /** Come back to a seat after a lost connection. */
  rejoin(token: string, send: (m: ServerMessage) => void): Guest | null {
    const g = this.guests.find((x) => x.token === token);
    if (!g) return null;
    if (!g.send) takeSeat(this.world, g.seat, g.name, this.world.players[g.seat].agent);
    Object.assign(g, { send, view: new View(g.seat), queue: [], got: 0, ack: 0, credit: 0, late: 0, quiet: 0 });
    return g;
  }

  /** The connection is gone. A bot plays on and the seat is kept for a while. */
  drop(g: Guest): void {
    if (!g.send) return;
    g.send = null; g.quiet = 0;
    leaveSeat(this.world, g.seat);
  }

  /** `first` is the number of the first command in the list. Returns false for nonsense. */
  receive(g: Guest, first: unknown, rows: readonly unknown[]): boolean {
    if (!Number.isSafeInteger(first) || rows.length > MAX_QUEUE) return false;
    for (let i = 0; i < rows.length; i++) {
      const cmd = unpackCommand(rows[i]), seq = (first as number) + i;
      if (!cmd) return false;
      if (seq <= g.got) continue;
      g.got = seq;
      g.queue.push({ seq, cmd });
    }
    // Keep the newest: old movement is worth less than being up to date.
    if (g.queue.length > MAX_QUEUE) g.queue.splice(0, g.queue.length - MAX_QUEUE);
    g.quiet = 0;
    return true;
  }

  private commands(): Map<number, Command[]> {
    const all = new Map<number, Command[]>();
    for (const g of this.guests) {
      if (!g.send) continue;
      g.credit = Math.min(CREDIT, g.credit + 1);
      const run = g.queue.splice(0, Math.min(3, g.credit));
      g.late = run.length ? 0 : g.late + 1;
      if (run.length) { g.credit -= run.length; g.ack = run[run.length - 1].seq; all.set(g.seat, run.map((r) => r.cmd)); }
      else if (g.late <= CREDIT) all.set(g.seat, []); // hold still for a moment, then catch up
      else { const p = this.world.players[g.seat]; g.credit = 0; all.set(g.seat, [{ ...IDLE, yaw: p.yaw, pitch: p.pitch, crouch: p.crouch > 0.5 }]); }
    }
    return all;
  }

  /** Where a player was at a moment in the recent past. */
  private ghost(id: number, at: number, now: Ghost): Ghost {
    const newest = this.world.tick - 1, t = Math.min(newest, Math.max(this.world.tick - MAX_REWIND, at)), i = Math.floor(t), k = t - i;
    const a = this.history[i % HISTORY]?.[id], b = this.history[Math.min(newest, i + 1) % HISTORY]?.[id];
    if (!a || !b || Math.hypot(a.x - b.x, a.z - b.z) > 1.5) return b ?? a ?? now;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, crouch: a.crouch + (b.crouch - a.crouch) * k };
  }

  tick(): void {
    const w = this.world, tick = w.tick;
    for (const e of step(w, this.commands(), { ghost: (o, at) => this.ghost(o.id, at, o) })) this.events.push({ ...e, tick });
    this.history[tick % HISTORY] = w.players.map((p) => ({ x: p.x, y: p.y, z: p.z, crouch: p.crouch }));

    for (const g of [...this.guests]) {
      g.quiet++;
      if (g.send && g.quiet > AWAY) { g.send({ t: 'no', why: 'You were away for too long' }); this.drop(g); this.guests.splice(this.guests.indexOf(g), 1); }
      else if (!g.send && g.quiet > SEAT_KEPT) this.guests.splice(this.guests.indexOf(g), 1);
    }
    if (w.tick % SNAPSHOT_EVERY === 0) {
      this.sight.update(w);
      for (const g of this.guests) g.send?.(g.view.snapshot(w, this.sight, this.events, g.ack, g.queue.length));
      this.events = [];
    }
    if (w.match!.phase === 'over' && ++this.over > NEXT_MATCH) this.restart();
  }

  private restart(): void {
    this.over = 0;
    const tick = this.world.tick;
    this.world = this.fresh();
    this.world.tick = tick; // clients time everything by the tick, so it never goes back
    this.world.nextField = tick * 100;
    this.sight = new TeamSight(); this.history = [];
    for (const g of this.guests) if (g.send) takeSeat(this.world, g.seat, g.name, g.agent);
    this.events.push({ type: 'round', by: -1, tick });
  }
}
const HISTORY = MAX_REWIND + 8;
