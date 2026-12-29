// Casting skills and running what they leave behind: clouds, fires, walls, beacons and beams.
import { BODY, TICK } from './rules.ts';
import { AGENTS, SKILL, ULT_COST } from './agents.ts';
import type { Skill, SkillKind } from './agents.ts';
import { WALL_HEIGHT, cellAt, raycastMap } from './map.ts';
import type { GameMap } from './map.ts';
import { DEG, eyeHeight } from './state.ts';
import type { Field, GameEvent, Player, World } from './state.ts';
import { enemies, hurt } from './combat.ts';
import { clear } from './sight.ts';

export const skillOf = (p: Player, slot: number): Skill => AGENTS[p.agent].skills[slot - 1];

/** Slot 1 is Q, 2 is E, 3 is X. */
export const ready = (world: World, p: Player, slot: number): boolean =>
  p.alive && world.match?.phase !== 'prep' && world.match?.phase !== 'over' && p.using === 0 &&
  (slot === 3 ? p.ult >= ULT_COST : p.charges[slot - 1] > 0);

const forward = (yaw: number, pitch: number) => ({ x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) });
const floorAt = (map: GameMap, x: number, z: number): number => { const h = map.heights[cellAt(map, x, z)] ?? 0; return h >= WALL_HEIGHT ? 0 : h; };

/** The ground at the point a player is looking at. */
export function aimSpot(world: World, p: Player, yaw = p.yaw, pitch = p.pitch): { x: number; y: number; z: number } {
  const d = forward(yaw, pitch), oy = p.y + eyeHeight(p);
  const hit = raycastMap(world.map, p.x, oy, p.z, d.x, d.y, d.z, SKILL.reach);
  // Step back from a wall, so the spot is in front of it and not inside.
  const t = Math.max(0, (hit?.t ?? SKILL.reach) - (hit && hit.ny <= 0 ? 0.7 : 0));
  const x = p.x + d.x * t, z = p.z + d.z * t;
  return { x, y: floorAt(world.map, x, z), z };
}

/** Where a barrier would stand: ends stop at the nearest walls so it leaves no gap and pokes through nothing. */
export function aimWall(world: World, p: Player, yaw = p.yaw): { ax: number; az: number; bx: number; bz: number; y: number } {
  const f = forward(yaw, 0), k = SKILL.barrier, rx = -f.z, rz = f.x;
  const ahead = Math.min(k.ahead, (raycastMap(world.map, p.x, p.y + 1.2, p.z, f.x, 0, f.z, k.ahead + 0.3)?.t ?? 99) - 0.3);
  const x = p.x + f.x * ahead, z = p.z + f.z * ahead;
  const reach = (s: number) => raycastMap(world.map, x, p.y + 1.2, z, rx * s, 0, rz * s, k.half)?.t ?? k.half;
  const l = reach(-1), r = reach(1);
  return { ax: x - rx * l, az: z - rz * l, bx: x + rx * r, bz: z + rz * r, y: floorAt(world.map, x, z) };
}

export function thrown(p: Player, yaw = p.yaw, pitch = p.pitch): Pick<Field, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz'> {
  const d = forward(yaw, pitch), s = SKILL.throwSpeed;
  return { x: p.x + d.x * 0.3, y: p.y + eyeHeight(p) - 0.1, z: p.z + d.z * 0.3, vx: d.x * s, vy: d.y * s + SKILL.throwLift, vz: d.z * s };
}

/** Move a thrown object one tick. Returns true once it rests on something. The aiming preview uses this too. */
export function fly(map: GameMap, o: Pick<Field, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz'>): boolean {
  if (!o.vx && !o.vy && !o.vz) return true;
  o.vy -= SKILL.gravity * TICK;
  const speed = Math.hypot(o.vx, o.vy, o.vz), far = speed * TICK;
  const hit = raycastMap(map, o.x, o.y, o.z, o.vx / speed, o.vy / speed, o.vz / speed, far + 0.06);
  const t = hit ? Math.max(0, hit.t - 0.06) : far;
  o.x += (o.vx / speed) * t; o.y += (o.vy / speed) * t; o.z += (o.vz / speed) * t;
  if (!hit) return false;
  if (hit.ny > 0) { o.vx = o.vy = o.vz = 0; return true; }
  if (hit.nx) o.vx *= -0.3;
  if (hit.nz) o.vz *= -0.3;
  if (hit.ny) o.vy *= -0.3;
  return false;
}

/** The hurt teammate nearest the crosshair, else the caster if hurt, else nobody. */
function mendTarget(world: World, p: Player): Player | null {
  const f = forward(p.yaw, p.pitch);
  let best: Player | null = null, score = Math.cos(12 * DEG);
  for (const o of world.players) {
    if (o === p || !o.alive || p.team < 0 || o.team !== p.team || o.hp >= o.maxHp) continue;
    const dx = o.x - p.x, dy = o.y + 1 - p.y - eyeHeight(p), dz = o.z - p.z, d = Math.hypot(dx, dy, dz);
    const c = (dx * f.x + dy * f.y + dz * f.z) / d;
    if (d < SKILL.mend.reach && c > score && clear(world, p, o.x, o.y + 1, o.z)) { best = o; score = c; }
  }
  return best ?? (p.hp < p.maxHp ? p : null);
}
export const fallenNear = (world: World, p: Player): Player | null =>
  world.players.find((o) => !o.alive && world.match && o.team === p.team && Math.hypot(o.x - p.x, o.z - p.z) < SKILL.revive.reach) ?? null;

/** Skills that only touch the caster's own body, so a client can show them without waiting. */
export const predictable = (p: Player, slot: number): boolean => ['dash', 'overdrive'].includes(AGENTS[p.agent].skills[slot - 1]?.kind);

export function cast(world: World, p: Player, slot: number, moveX: number, moveY: number, events: GameEvent[]): void {
  if ((slot !== 1 && slot !== 2 && slot !== 3) || !ready(world, p, slot)) return;
  const kind = skillOf(p, slot).kind;
  const add = (f: Partial<Field>) => {
    world.fields.push({ id: world.nextField++, kind, by: p.id, team: p.team, x: p.x, y: p.y, z: p.z, vx: 0, vy: 0, vz: 0, live: false, left: 0, hp: 0, ax: 0, az: 0, bx: 0, bz: 0, ...f });
  };
  switch (kind) {
    case 'dash': {
      const still = !moveX && !moveY, mx = moveX, my = still ? 1 : moveY, len = Math.hypot(mx, my), s = Math.sin(p.yaw), c = Math.cos(p.yaw);
      p.dashX = (mx * c - my * s) / len; p.dashZ = (-mx * s - my * c) / len; p.dash = SKILL.dash.time;
      break;
    }
    case 'overdrive': p.rush = SKILL.overdrive.time; break;
    case 'eclipse': for (const o of world.players) if (enemies(p, o)) o.dark = SKILL.eclipse.time; break;
    case 'mend': {
      const o = mendTarget(world, p);
      if (!o) { events.push({ type: 'refused', by: p.id, skill: kind }); return; }
      o.regen = SKILL.mend.amount;
      break;
    }
    case 'revive': {
      const o = fallenNear(world, p);
      if (!o) { events.push({ type: 'refused', by: p.id, skill: kind }); return; }
      Object.assign(o, { alive: true, hp: o.maxHp, y: floorAt(world.map, o.x, o.z), vx: 0, vy: 0, vz: 0, grounded: true, crouch: 0, blind: 0, stun: 0, reloading: 0, equipping: 0.6, ammo: [0, 12] });
      events.push({ type: 'revived', by: o.id });
      break;
    }
    case 'smoke': add({ ...aimSpot(world, p), left: SKILL.smoke.arm }); break;
    case 'sunfall': add({ ...aimSpot(world, p), left: SKILL.sunfall.arm }); break;
    case 'barrier': {
      const w = aimWall(world, p);
      add({ ...w, x: (w.ax + w.bx) / 2, z: (w.az + w.bz) / 2, live: true, left: SKILL.barrier.time, hp: SKILL.barrier.hp });
      break;
    }
    case 'flash': add({ ...thrown(p), left: SKILL.flash.fuse }); break;
    default: add({ ...thrown(p), left: 6 }); // fire, radar and shock act where they land
  }
  if (slot === 3) p.ult = 0; else p.charges[slot - 1]--;
  if (!world.match) { p.charges = [1, 1]; p.ult = ULT_COST; } // the range never runs out
  if (kind !== 'dash' && kind !== 'overdrive') p.equipping = Math.max(p.equipping, 0.35);
  p.scope = 0;
  events.push({ type: 'cast', by: p.id, kind, slot });
}

const within = (f: Field, o: Player, r: number): boolean => Math.hypot(o.x - f.x, o.z - f.z) < r && o.y < f.y + 2.5 && o.y > f.y - 2.5;

export function runFields(world: World, events: GameEvent[]): void {
  for (const f of world.fields) {
    const by = world.players[f.by], landed = f.vx || f.vy || f.vz ? fly(world.map, f) : true;
    f.left -= TICK;
    if (!f.live) {
      const thrownKind = f.kind === 'fire' || f.kind === 'radar' || f.kind === 'shock';
      if (thrownKind ? !landed : f.left > 0) continue;
      events.push({ type: 'burst', by: f.by, kind: f.kind, x: f.x, y: f.y, z: f.z });
      if (f.kind === 'flash') { blind(world, f, by); f.left = 0; continue; }
      if (f.kind === 'shock') {
        for (const o of world.players) {
          if (o.alive && enemies(by, o) && Math.hypot(o.x - f.x, o.z - f.z) < SKILL.shock.radius && !wallBetween(world.map, f.x, f.y + 0.5, f.z, o)) o.stun = SKILL.shock.time;
        }
        f.left = 0;
        continue;
      }
      f.live = true;
      f.left = SKILL[f.kind as 'smoke' | 'fire' | 'radar' | 'sunfall'].time;
    }
    if (f.kind === 'radar') {
      for (const o of world.players) if (o.alive && enemies(by, o) && Math.hypot(o.x - f.x, o.z - f.z) < SKILL.radar.radius) o.revealed = SKILL.radar.mark;
    }
    if ((f.kind === 'fire' || f.kind === 'sunfall') && world.tick % 16 === 0) {
      const k = SKILL[f.kind];
      for (const o of world.players) {
        // Teammates are safe. Your own fire is not safe for you.
        if (o.alive && (enemies(by, o) || o === by) && within(f, o, k.radius)) hurt(world, by, o, k.dps / 4, f.kind === 'fire' ? 'Cinder' : 'Sunfall', 'body', { x: o.x, y: o.y + 0.6, z: o.z }, events);
      }
    }
  }
  if (world.fields.some((f) => f.left <= 0 || (f.kind === 'barrier' && f.hp <= 0))) {
    for (const f of world.fields) if (f.kind === 'barrier' && f.hp <= 0) events.push({ type: 'broken', by: f.by, x: f.x, z: f.z });
    world.fields = world.fields.filter((f) => f.left > 0 && !(f.kind === 'barrier' && f.hp <= 0));
  }
}

function wallBetween(map: GameMap, x: number, y: number, z: number, o: Player): boolean {
  const dx = o.x - x, dy = o.y + 0.9 - y, dz = o.z - z, d = Math.hypot(dx, dy, dz);
  return d > 0.01 && !!raycastMap(map, x, y, z, dx / d, dy / d, dz / d, d);
}

function blind(world: World, f: Field, by: Player): void {
  for (const o of world.players) {
    if (!o.alive || !(enemies(by, o) || o === by)) continue;
    const dx = f.x - o.x, dy = f.y - o.y - eyeHeight(o), dz = f.z - o.z, d = Math.hypot(dx, dy, dz);
    if (d > SKILL.flash.range || !clear(world, o, f.x, f.y, f.z)) continue;
    const v = forward(o.yaw, o.pitch), facing = (dx * v.x + dy * v.y + dz * v.z) / Math.max(d, 0.01);
    o.blind = Math.max(o.blind, facing > 0.35 ? SKILL.flash.blind : SKILL.flash.glance);
  }
}

/** Count down everything that is affecting a player. */
export function runStatus(p: Player): void {
  for (const k of ['blind', 'stun', 'dark', 'revealed', 'rush'] as const) if (p[k] > 0) p[k] = Math.max(0, p[k] - TICK);
  if (p.regen > 0) {
    const h = Math.min(p.regen, (SKILL.mend.amount / SKILL.mend.time) * TICK);
    p.regen -= h;
    p.hp = Math.min(p.maxHp, p.hp + h);
  }
}
export const calm = { blind: 0, stun: 0, dark: 0, revealed: 0, rush: 0, regen: 0, dash: 0 };

/** Keep a player's circle out of barriers. */
export function pushOffBarriers(world: World, p: Player): void {
  for (const f of world.fields) {
    if (f.kind !== 'barrier' || p.y > f.y + SKILL.barrier.height) continue;
    const ex = f.bx - f.ax, ez = f.bz - f.az, len2 = ex * ex + ez * ez;
    const t = len2 ? Math.min(1, Math.max(0, ((p.x - f.ax) * ex + (p.z - f.az) * ez) / len2)) : 0;
    const dx = p.x - f.ax - ex * t, dz = p.z - f.az - ez * t, d = Math.hypot(dx, dz), min = BODY.radius + 0.15;
    if (d >= min || d === 0) continue;
    p.x += (dx / d) * (min - d); p.z += (dz / d) * (min - d);
    const into = (p.vx * dx + p.vz * dz) / d;
    if (into < 0) { p.vx -= (into * dx) / d; p.vz -= (into * dz) / d; }
  }
}

export type { SkillKind };
