// What blocks a line of sight or a bullet besides the map itself.
import { BODY } from './rules.ts';
import { SKILL } from './agents.ts';
import { raycastMap } from './map.ts';
import { eyeHeight } from './state.ts';
import type { Field, Player, World } from './state.ts';

/** The nearest barrier along a ray, or null. */
export function rayBarrier(world: World, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): { t: number; field: Field; nx: number; nz: number } | null {
  let best: { t: number; field: Field; nx: number; nz: number } | null = null;
  for (const f of world.fields) {
    if (f.kind !== 'barrier') continue;
    const ex = f.bx - f.ax, ez = f.bz - f.az, det = dx * ez - dz * ex;
    if (Math.abs(det) < 1e-9) continue;
    const t = ((f.ax - ox) * ez - (f.az - oz) * ex) / det, s = ((f.ax - ox) * dz - (f.az - oz) * dx) / det;
    const y = oy + dy * t;
    if (t < 0 || t > (best?.t ?? maxT) || s < 0 || s > 1 || y < f.y || y > f.y + SKILL.barrier.height) continue;
    const len = Math.hypot(ex, ez), side = Math.sign(det) || 1;
    best = { t, field: f, nx: (-ez / len) * side, nz: (ex / len) * side };
  }
  return best;
}

/** Can this player see a point? Walls, barriers and smoke all hide it, and an eclipse shortens sight. */
export function clear(world: World, a: Player, x: number, y: number, z: number): boolean {
  const oy = a.y + eyeHeight(a), dx = x - a.x, dy = y - oy, dz = z - a.z, d = Math.hypot(dx, dy, dz);
  if (d < 1e-6) return true;
  if (a.dark > 0 && d > SKILL.eclipse.sight) return false;
  const ux = dx / d, uy = dy / d, uz = dz / d;
  for (const f of world.fields) {
    if (f.kind !== 'smoke' || !f.live || d < 2) continue;
    const cx = f.x - a.x, cy = f.y + 1 - oy, cz = f.z - a.z;
    const t = Math.min(d, Math.max(0, cx * ux + cy * uy + cz * uz));
    if (Math.hypot(cx - ux * t, cy - uy * t, cz - uz * t) < SKILL.smoke.radius) return false;
  }
  return !rayBarrier(world, a.x, oy, a.z, ux, uy, uz, d) && !raycastMap(world.map, a.x, oy, a.z, ux, uy, uz, d);
}

export const headY = (p: Player): number => p.y + eyeHeight(p) + BODY.headAboveEye;
export const chestY = (p: Player): number => p.y + eyeHeight(p) * 0.68;
export const canSee = (world: World, a: Player, b: Player): boolean =>
  a.blind <= 0.25 && (clear(world, a, b.x, headY(b), b.z) || clear(world, a, b.x, chestY(b), b.z));
