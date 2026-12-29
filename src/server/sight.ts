// Which enemies a team may know about. Whoever is not in this set is never sent, so a wallhack has nothing to show.
import { chestY, clear, headY } from '../sim/sight.ts';
import type { Player, World } from '../sim/state.ts';

/** Look this far ahead, so an enemy is already there when someone comes round a corner with some lag. */
const AHEAD = 0.2, SIDE = 0.45;
/** Snapshots an enemy stays known after disappearing. */
const LINGER = 8;

export class TeamSight {
  /** Per team: enemy id to snapshots left. */
  private known: [Map<number, number>, Map<number, number>] = [new Map(), new Map()];

  update(world: World): void {
    for (const team of [0, 1]) {
      const eyes = world.players.filter((p) => p.team === team && p.alive).flatMap((p) => [p, ahead(p)]);
      const known = this.known[team];
      for (const o of world.players) {
        if (o.team === team) continue;
        if (o.revealed > 0 || eyes.some((e) => glimpse(world, e, o))) known.set(o.id, LINGER);
        else { const left = (known.get(o.id) ?? 0) - 1; if (left > 0) known.set(o.id, left); else known.delete(o.id); }
      }
    }
  }
  knows(team: number, id: number): boolean { return this.known[team].has(id); }
}

const ahead = (p: Player): Player => ({ ...p, x: p.x + p.vx * AHEAD, z: p.z + p.vz * AHEAD });

function glimpse(world: World, e: Player, o: Player): boolean {
  const d = Math.hypot(o.x - e.x, o.z - e.z) || 1, sx = (-(o.z - e.z) / d) * SIDE, sz = ((o.x - e.x) / d) * SIDE;
  const next = ahead(o), h = headY(o), c = chestY(o);
  return clear(world, e, o.x, h, o.z) || clear(world, e, o.x, c, o.z) || clear(world, e, o.x + sx, c, o.z + sz) || clear(world, e, o.x - sx, c, o.z - sz)
    || clear(world, e, next.x, h, next.z);
}

export const teamSees = (world: World, team: number, x: number, y: number, z: number): boolean =>
  world.players.some((p) => p.team === team && p.alive && clear(world, p, x, y, z));
