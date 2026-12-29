// Turns the true world into what one player is allowed to know, and sends only what changed.
// The receiving player is always number 0 in their own view, so ids are swapped on the way out.
import type { Field, GameEvent, Player, World } from '../sim/state.ts';
import { FLAG } from '../net/protocol.ts';
import type { Card, Heard, MatchView, Row, Self, Snapshot } from '../net/protocol.ts';
import { teamSees } from './sight.ts';
import type { TeamSight } from './sight.ts';

const PRIVATE = new Set(['id', 'kind', 'name', 'mind', 'rng']);
/** Metres at which footsteps, reloads and the like can be heard. */
const EARSHOT = 30;
const cm = (n: number) => Math.round(n * 100);

/** Remembers the last value sent for each key and returns only the differences. */
class Delta {
  private sent = new Map<string, string>();
  changes<T extends object>(prefix: string, o: T): Partial<T> | undefined {
    let out: Partial<T> | undefined;
    for (const k in o) {
      const s = JSON.stringify(o[k]);
      if (this.sent.get(prefix + k) === s) continue;
      this.sent.set(prefix + k, s);
      out ??= {};
      out[k] = o[k];
    }
    return out;
  }
}

export class View {
  readonly me: number;
  private delta = new Delta();
  private fields = new Set<number>();

  constructor(me: number) { this.me = me; }
  private id(i: number): number { return i === this.me ? 0 : i === 0 ? this.me : i; }

  snapshot(world: World, sight: TeamSight, events: readonly (GameEvent & { tick: number })[], ack: number, q: number): Snapshot {
    const me = world.players[this.me], m = world.match!, out: Snapshot = { t: 's', tick: world.tick, ack, q, p: [] };
    const known = (o: Player) => o.team === me.team || sight.knows(me.team, o.id);

    const cards: [number, Card][] = [];
    for (const o of world.players) {
      const card: Card = { name: o.name, team: o.team, agent: o.agent, kills: o.kills, deaths: o.deaths, alive: o.alive };
      if (o.team === me.team) Object.assign(card, { credits: o.credits, shield: o.shield, gun: o.guns[0], hp: Math.ceil(o.hp) });
      const c = this.delta.changes(`c${o.id}.`, card);
      if (c) cards.push([this.id(o.id), c]);
      if (o !== me && known(o)) out.p.push(this.row(o, o.team === me.team));
    }
    if (cards.length) out.c = cards;

    const self: Record<string, unknown> = {};
    for (const k in me) if (!PRIVATE.has(k)) { const v = me[k as keyof Player]; self[k] = typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v; }
    out.me = this.delta.changes('me.', self) as Self | undefined;

    const f = m.flare, seesFlare = f.state === 'planted' || f.state === 'defused' || f.state === 'exploded' || me.team === m.attackers || (f.state === 'dropped' && teamSees(world, me.team, f.x, 0.2, f.z));
    const view: MatchView = {
      phase: m.phase, timeLeft: Math.ceil(m.timeLeft), round: m.round, score: m.score, attackers: m.attackers, winner: m.winner, reason: m.reason,
      // Defenders are only told where the flare is once it is planted or in view.
      flare: seesFlare ? { ...f, carrier: f.carrier < 0 ? -1 : this.id(f.carrier), x: f.state === 'carried' ? 0 : cm(f.x) / 100, z: f.state === 'carried' ? 0 : cm(f.z) / 100 } : { state: 'carried', carrier: -1, x: 0, z: 0, site: 'A' },
      drops: m.drops.map((d) => ({ weapon: d.weapon, ammo: 0, x: cm(d.x) / 100, z: cm(d.z) / 100, wait: d.wait > 0 ? 1 : 0 })),
    };
    out.m = this.delta.changes('m.', view);

    const here = new Set<number>(), set: Field[] = [];
    for (const x of world.fields) {
      // Something an enemy has thrown is secret until you could see it or it goes off.
      if (!x.live && x.team !== me.team && !this.fields.has(x.id) && !teamSees(world, me.team, x.x, x.y + 0.3, x.z)) continue;
      here.add(x.id);
      // Time left is counted down by the client, so on its own it is not a change.
      const { left, ...rest } = x;
      for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'hp'] as const) rest[k] = Math.round(rest[k] * 100) / 100;
      if (this.delta.changes(`f${x.id}.`, rest)) set.push({ ...rest, by: this.id(x.by), left: Math.round(left * 100) / 100 });
    }
    if (set.length) out.f = set;
    const gone = [...this.fields].filter((i) => !here.has(i));
    if (gone.length) out.gone = gone;
    this.fields = here;

    const heard = events.flatMap((e) => this.event(world, me, known, e) ?? []);
    if (heard.length) out.e = heard;
    return out;
  }

  private row(o: Player, mate: boolean): Row {
    const flags = (o.grounded ? FLAG.grounded : 0) | (o.revealed > 0 ? FLAG.revealed : 0) | (o.using > 0 ? FLAG.using : 0);
    const r: Row = [this.id(o.id), cm(o.x), cm(o.y), cm(o.z), cm(o.vx), cm(o.vz), Math.round(o.yaw * 1000), Math.round(o.pitch * 1000), cm(o.crouch), flags, o.guns[o.slot]];
    if (mate && (o.blind || o.stun || o.dark || o.rush || o.regen)) r.push([o.blind, o.stun, o.dark, o.rush, o.regen].map((n) => Math.round(n * 10) / 10) as [number, number, number, number, number]);
    return r;
  }

  /** The event as this player may learn of it, or null. */
  private event(world: World, me: Player, known: (o: Player) => boolean, e: GameEvent & { tick: number }): Heard | null {
    const out = { ...e, by: e.by < 0 ? -1 : this.id(e.by) } as Heard & { target?: number };
    if (e.type === 'hit') out.target = this.id(e.target);
    if (e.by < 0 || e.type === 'planted' || e.type === 'defused' || e.type === 'burst' || e.type === 'broken' || e.type === 'revived') return out;
    const by = world.players[e.by], mine = e.by === this.me, seen = known(by);
    // A sound gives a direction, not an exact spot.
    const place = () => { if (!mine) { out.ox = seen ? cm(by.x) / 100 : Math.round(by.x); out.oz = seen ? cm(by.z) / 100 : Math.round(by.z); } };
    switch (e.type) {
      case 'bought': case 'sold': case 'refused': case 'gun-taken': case 'reloaded': case 'pickup': case 'drop': case 'respawn': return mine ? out : null;
      case 'shot': place(); return round(out);
      case 'hit': {
        const victim = world.players[e.target];
        if (e.target === this.me) place();
        if (!mine && e.target !== this.me) {
          Object.assign(out, { damage: 0 });
          if (!known(victim)) { if (!e.killed) return null; Object.assign(out, { x: 0, y: -50, z: 0 }); }
        }
        return round(out);
      }
      case 'cast': if (e.kind === 'eclipse') { place(); return out; }
    }
    if (by.team === me.team) return out;
    const ears = me.alive ? [me] : world.players.filter((p) => p.team === me.team && p.alive);
    if (!ears.some((p) => Math.hypot(p.x - by.x, p.z - by.z) < EARSHOT)) return null;
    place();
    return out;
  }
}

function round(e: Heard): Heard {
  const o = e as unknown as Record<string, unknown>;
  for (const k of ['x', 'y', 'z', 'dx', 'dy', 'dz']) if (typeof o[k] === 'number') o[k] = Math.round((o[k] as number) * 1000) / 1000;
  return e;
}
