// A client's copy of an online match. It runs its own player ahead of the server so controls feel
// instant, and shows everyone else slightly in the past so they move smoothly.
// No DOM and no sockets in here: the caller passes messages and the time.
import { APHELION } from '../sim/map.ts';
import { TICK } from '../sim/rules.ts';
import { act } from '../sim/world.ts';
import type { Command, GameEvent, World } from '../sim/world.ts';
import { createMatch } from '../sim/match.ts';
import { FLAG, SNAPSHOT_EVERY, packCommand, unpackCommand } from './protocol.ts';
import type { CommandRow, Heard, Row, Snapshot } from './protocol.ts';

/** Players nobody on the team can see are parked far below the map. */
const NOWHERE = -50;
/** Events the client already produced itself while predicting its own player. */
const PREDICTED = new Set(['jump', 'land', 'step', 'equip', 'reload', 'reloaded', 'dry', 'bought', 'sold', 'planting', 'defusing']);
/** Things others do, shown when the picture of them catches up; everything else is shown at once. */
const TIMED = new Set(['shot', 'jump', 'land', 'step', 'equip', 'reload', 'dry', 'cast', 'planting', 'defusing']);

export class NetGame {
  readonly world: World;
  /** Set when a player's team or agent changed, so their model has to be rebuilt. */
  recast = false;
  /** How fast to run the local clock so the server always has one or two commands waiting. */
  pace = 1;
  /** Round trip in ms, smoothed. */
  ping = 0;
  /** Largest recent correction by the server, in metres. For tests and the debug view. */
  correction = 0;
  /** Where to draw the own player relative to the predicted position while a correction fades. */
  nudge = { x: 0, y: 0, z: 0 };

  private seq = 0;
  private pending: { seq: number; cmd: Command; sent: number }[] = [];
  private snaps: { tick: number; rows: Map<number, Row> }[] = [];
  private later: Heard[] = [];
  private offsets: number[] = [];
  private offset = 0; private delay = 6;
  private shown = 0;

  constructor() {
    this.world = createMatch(APHELION, { seed: 1, skill: 0 });
    for (const p of this.world.players) { p.mind = null; p.kind = p.id ? 'bot' : 'human'; if (p.id) p.y = NOWHERE; }
  }
  get ready(): boolean { return this.snaps.length > 0; }

  /** Take in a snapshot. Returns events to show now, and how far the own player was moved. */
  receive(s: Snapshot, now: number): { events: Heard[]; moved: { x: number; y: number; z: number } } {
    const w = this.world, me = w.players[0], m = w.match!;
    w.tick = s.tick;
    for (const [id, c] of s.c ?? []) {
      const p = w.players[id], { gun, ...rest } = c;
      if ((c.team !== undefined && c.team !== p.team) || (c.agent !== undefined && c.agent !== p.agent)) this.recast = true;
      Object.assign(p, rest);
      if (gun !== undefined && id) p.guns[0] = gun;
    }
    if (s.m) Object.assign(m, s.m);
    for (const f of s.f ?? []) { const i = w.fields.findIndex((x) => x.id === f.id); if (i < 0) w.fields.push(f); else w.fields[i] = f; }
    if (s.gone) w.fields = w.fields.filter((f) => !s.gone!.includes(f.id));

    this.snaps.push({ tick: s.tick, rows: new Map(s.p.map((r) => [r[0], r])) });
    if (this.snaps.length > 40) this.snaps.shift();
    this.clock(s.tick, now);

    // Go back to what the server knows, then redo everything it has not seen yet.
    const was = { x: me.x, y: me.y, z: me.z }, first = this.snaps.length === 1;
    for (const c of this.pending) if (c.seq === s.ack) this.ping += (now - c.sent - this.ping) * (this.ping ? 0.1 : 1);
    this.pending = this.pending.filter((c) => c.seq > s.ack);
    Object.assign(this.truth, s.me);
    Object.assign(me, copy(this.truth));
    const quiet: GameEvent[] = [];
    for (const c of this.pending) if (me.alive) act(w, me, { ...c.cmd }, quiet, { predict: true });
    const moved = { x: me.x - was.x, y: me.y - was.y, z: me.z - was.z }, far = Math.hypot(moved.x, moved.y, moved.z);
    this.correction = first ? 0 : Math.max(this.correction * 0.98, far);
    // Small errors slide away; a teleport such as a new round is shown as it is.
    if (far < 2 && !first) { this.nudge.x -= moved.x; this.nudge.y -= moved.y; this.nudge.z -= moved.z; } else this.nudge = { x: 0, y: 0, z: 0 };
    this.pace += (1 - Math.max(-0.04, Math.min(0.04, (s.q - 2) * 0.012)) - this.pace) * 0.1;

    const events: Heard[] = [];
    for (const e of s.e ?? []) {
      if (e.by === 0 && (PREDICTED.has(e.type) || (e.type === 'refused' && !e.skill) || (e.type === 'cast' && (e.kind === 'dash' || e.kind === 'overdrive')))) continue;
      if (e.by > 0 && TIMED.has(e.type)) this.later.push(e); else events.push(e);
    }
    return { events, moved };
  }
  /** The own player exactly as the server last described them. */
  private truth: Partial<World['players'][number]> = {};

  /** Track the server's clock from arrival times, and how much they vary. */
  private clock(tick: number, now: number): void {
    this.offsets.push(tick - now / 1000 / TICK);
    if (this.offsets.length > 96) this.offsets.shift();
    const best = Math.max(...this.offsets), sorted = this.offsets.map((o) => best - o).sort((a, b) => a - b);
    const late = sorted[Math.floor(sorted.length * 0.95)], want = Math.min(18, SNAPSHOT_EVERY + 1.5 + late);
    if (this.offsets.length === 1 || Math.abs(best - this.offset) > 30) { this.offset = best; this.delay = want + 2; } else { this.offset += (best - this.offset) * 0.05; this.delay += (want - this.delay) * (want > this.delay ? 0.1 : 0.01); }
  }

  /** Run one local tick. Returns what the own player did, and the row to send. */
  tick(cmd: Command, now: number): { events: GameEvent[]; seq: number; row: CommandRow } {
    const row = packCommand({ ...cmd, at: this.shown }), sent = unpackCommand(row)!, me = this.world.players[0], events: GameEvent[] = [];
    this.pending.push({ seq: ++this.seq, cmd: sent, sent: now });
    if (this.pending.length > 128) this.pending.shift();
    if (me.alive) act(this.world, me, { ...sent }, events, { predict: true });
    for (const f of this.world.fields) if (f.live) f.left = Math.max(0.01, f.left - TICK);
    return { events, seq: this.seq, row };
  }

  /** Place everyone else for this frame. Returns events whose moment has come. */
  place(now: number, dt: number): Heard[] {
    const w = this.world, fade = Math.exp(-dt * 12);
    this.nudge.x *= fade; this.nudge.y *= fade; this.nudge.z *= fade;
    const newest = this.snaps[this.snaps.length - 1];
    if (!newest) return [];
    const t = Math.min(newest.tick, Math.max(this.shown, now / 1000 / TICK + this.offset - this.delay));
    this.shown = t;
    let i = this.snaps.length - 1;
    while (i > 0 && this.snaps[i].tick > t) i--;
    const a = this.snaps[i], b = this.snaps[Math.min(this.snaps.length - 1, i + 1)];
    const k = b.tick > a.tick ? Math.min(1, Math.max(0, (t - a.tick) / (b.tick - a.tick))) : 0;
    for (const p of w.players) {
      if (!p.id) continue;
      const q = b.rows.get(p.id), r = a.rows.get(p.id) ?? (k > 0.5 ? q : undefined);
      if (!r) { p.y = NOWHERE; p.vx = p.vz = 0; p.revealed = 0; continue; }
      const jump = !q || Math.hypot(q[1] - r[1], q[2] - r[2], q[3] - r[3]) > 200, n = jump ? r : q;
      const mix = (j: 1 | 2 | 3 | 4 | 5 | 7 | 8) => r[j] + (n[j] - r[j]) * k;
      p.x = mix(1) / 100; p.y = mix(2) / 100; p.z = mix(3) / 100; p.vx = mix(4) / 100; p.vz = mix(5) / 100;
      const turn = (n[6] - r[6]) / 1000;
      p.yaw = r[6] / 1000 + (turn - Math.PI * 2 * Math.round(turn / (Math.PI * 2))) * k;
      p.pitch = mix(7) / 1000; p.crouch = mix(8) / 100;
      p.grounded = !!(r[9] & FLAG.grounded); p.revealed = r[9] & FLAG.revealed ? 1 : 0; p.using = r[9] & FLAG.using ? 1 : 0;
      // Which gun is in hand; the slot only matters for showing the right model.
      if (r[10] === 1) p.slot = 1; else { p.slot = 0; p.guns[0] = r[10]; }
      [p.blind, p.stun, p.dark, p.rush, p.regen] = r[11] ?? [0, 0, 0, 0, 0];
    }
    const due = this.later.filter((e) => (e.tick ?? 0) <= t);
    if (due.length) this.later = this.later.filter((e) => (e.tick ?? 0) > t);
    return due;
  }

  hidden(id: number): boolean { return this.world.players[id].y < NOWHERE / 2; }
}

/** State is plain data, and predicting must not write into the original. */
const copy = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;
