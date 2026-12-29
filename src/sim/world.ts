// The whole game state and the one function that advances it. No DOM, no Three.js, no clock:
// the same code runs in the browser today and on a dedicated server later.
import { BODY, MOVE, TARGET_HP, TARGET_RESPAWN, TICK, WEAPONS, recoil } from './rules.ts';
import type { WeaponDef } from './rules.ts';
import { CELL, cellHeight, raycastMap } from './map.ts';
import type { GameMap } from './map.ts';

/** One tick of player intent. This is all a client may ever send to a server. */
export interface Command {
  /** Strafe, +1 is right. */
  moveX: number;
  /** +1 is forward. */
  moveY: number;
  yaw: number;
  pitch: number;
  jump: boolean;
  crouch: boolean;
  walk: boolean;
  fire: boolean;
  reload: boolean;
  /** Weapon slot to switch to, or -1. */
  slot: number;
}

export const IDLE: Command = {
  moveX: 0, moveY: 0, yaw: 0, pitch: 0, jump: false, crouch: false, walk: false, fire: false, reload: false, slot: -1,
};

/** Plain data only, so state can be copied, sent and replayed. */
export interface Player {
  id: number;
  kind: 'human' | 'target';
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number;
  grounded: boolean;
  /** 0 standing, 1 fully crouched. */
  crouch: number;
  hp: number; maxHp: number; alive: boolean; respawnIn: number;
  slot: number;
  ammo: number[];
  cooldown: number;
  /** Seconds left; 0 means not reloading. */
  reloading: number;
  equipping: number;
  /** Position along the recoil curve, in shots. */
  heat: number;
  sinceShot: number;
  jumpBuffer: number;
  jumpHeld: boolean;
  fireHeld: boolean;
  stride: number;
  rng: number;
}

export interface World { tick: number; map: GameMap; players: Player[] }

export type Zone = 'head' | 'body';
export type GameEvent =
  | { type: 'shot'; by: number; slot: number; dx: number; dy: number; dz: number; x: number; y: number; z: number;
      surface: { nx: number; ny: number; nz: number } | null }
  | { type: 'hit'; by: number; target: number; zone: Zone; damage: number; killed: boolean; x: number; y: number; z: number }
  | { type: 'reload' | 'reloaded' | 'dry' | 'jump' | 'step' | 'respawn'; by: number }
  | { type: 'land'; by: number; speed: number }
  | { type: 'equip'; by: number; slot: number };

const DEG = Math.PI / 180;

function makePlayer(id: number, kind: Player['kind'], x: number, z: number): Player {
  return {
    id, kind, x, y: 0, z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouch: 0,
    hp: TARGET_HP, maxHp: TARGET_HP, alive: true, respawnIn: 0, slot: 0, ammo: WEAPONS.map((w) => w.mag),
    cooldown: 0, reloading: 0, equipping: 0, heat: 0, sinceShot: 9, jumpBuffer: 0, jumpHeld: false, fireHeld: false,
    stride: 0, rng: (0x9e3779b9 * (id + 1)) >>> 0,
  };
}

export function createWorld(map: GameMap): World {
  const players = [makePlayer(0, 'human', map.spawn.x, map.spawn.z)];
  map.targets.forEach((s, i) => players.push(makePlayer(i + 1, 'target', s.x, s.z)));
  return { tick: 0, map, players };
}

export const eyeHeight = (p: Player): number => BODY.eyeStand + (BODY.eyeCrouch - BODY.eyeStand) * p.crouch;
export const weaponOf = (p: Player): WeaponDef => WEAPONS[p.slot];

/** Current cone half-angle in degrees. The crosshair draws exactly this. */
export function spreadOf(p: Player): number {
  const s = weaponOf(p).spread;
  let deg = s.base + s.perShot * Math.min(p.heat, s.maxShots);
  // The first quarter of run speed is free, so a counter-strafe is accurate as soon as it bites.
  const pace = Math.hypot(p.vx, p.vz) / MOVE.runSpeed;
  deg += s.move * Math.min(1, Math.max(0, (pace - 0.25) / 0.75));
  if (!p.grounded) deg += s.air;
  else deg *= 1 + (s.crouchScale - 1) * p.crouch;
  return deg;
}

function random(p: Player): number { // mulberry32
  p.rng = (p.rng + 0x6d2b79f5) >>> 0;
  let t = p.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Advance the world by one tick. Humans without a command stand still. */
export function step(world: World, commands: ReadonlyMap<number, Command>): GameEvent[] {
  const events: GameEvent[] = [];
  for (const p of world.players) {
    if (!p.alive) {
      p.respawnIn -= TICK;
      if (p.respawnIn <= 0) { p.alive = true; p.hp = p.maxHp; events.push({ type: 'respawn', by: p.id }); }
      continue;
    }
    const cmd = p.kind === 'target' ? targetCommand(world, p) : sanitize(commands.get(p.id) ?? { ...IDLE, yaw: p.yaw, pitch: p.pitch });
    p.yaw = cmd.yaw;
    p.pitch = cmd.pitch;
    move(world, p, cmd, events);
    if (p.kind === 'human') useWeapon(world, p, cmd, events);
  }
  world.tick++;
  return events;
}

/** Commands will come from other people's machines one day, so never trust the numbers. */
function sanitize(c: Command): Command {
  const num = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
  return {
    ...c,
    moveX: num(c.moveX, -1, 1), moveY: num(c.moveY, -1, 1),
    yaw: Number.isFinite(c.yaw) ? c.yaw : 0, pitch: num(c.pitch, -1.55, 1.55),
  };
}

function targetCommand(world: World, p: Player): Command {
  const spot = world.map.targets[p.id - 1];
  if (!spot.moving) return IDLE;
  const leg = Math.floor(world.tick / 70) % 4;
  return { ...IDLE, moveX: leg === 0 || leg === 3 ? 1 : -1 };
}

function move(world: World, p: Player, cmd: Command, events: GameEvent[]): void {
  p.crouch = approach(p.crouch, cmd.crouch ? 1 : 0, TICK / MOVE.crouchTime);

  let ix = cmd.moveX, iy = cmd.moveY;
  const len = Math.hypot(ix, iy);
  if (len > 1) { ix /= len; iy /= len; }
  const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw);
  let wx = ix * cos - iy * sin, wz = -ix * sin - iy * cos;
  const push = Math.hypot(wx, wz);
  let top = MOVE.runSpeed * weaponOf(p).moveScale;
  if (cmd.walk) top *= MOVE.walkScale;
  top *= 1 + (MOVE.crouchScale - 1) * p.crouch;
  const wish = top * push;
  if (push > 0) { wx /= push; wz /= push; }

  if (p.grounded) {
    const speed = Math.hypot(p.vx, p.vz);
    if (speed > 0) {
      const keep = Math.max(0, speed - Math.max(speed, MOVE.stopSpeed) * MOVE.friction * TICK) / speed;
      p.vx *= keep; p.vz *= keep;
    }
  }
  // Only the speed missing along the wished direction is added. Pressing the opposite key
  // therefore brakes far harder than letting go: that is the counter-strafe.
  const missing = wish - (p.vx * wx + p.vz * wz);
  if (missing > 0) {
    const add = Math.min(missing, (p.grounded ? MOVE.accel : MOVE.airAccel) * MOVE.runSpeed * TICK);
    p.vx += wx * add; p.vz += wz * add;
  }
  const speed = Math.hypot(p.vx, p.vz), cap = MOVE.runSpeed * 1.06;
  if (speed > cap) { p.vx *= cap / speed; p.vz *= cap / speed; }

  p.jumpBuffer = cmd.jump && !p.jumpHeld ? MOVE.jumpBuffer : p.jumpBuffer - TICK;
  p.jumpHeld = cmd.jump;
  if (p.grounded && p.jumpBuffer > 0) {
    p.vy = MOVE.jumpSpeed; p.grounded = false; p.jumpBuffer = 0;
    events.push({ type: 'jump', by: p.id });
  }

  p.x += p.vx * TICK; p.z += p.vz * TICK;
  separate(world, p);
  collide(world.map, p);

  const falling = p.vy;
  if (!p.grounded) {
    p.y += p.vy * TICK - 0.5 * MOVE.gravity * TICK * TICK;
    p.vy -= MOVE.gravity * TICK;
  }
  const ground = groundUnder(world.map, p);
  if (p.y <= ground && (p.vy <= 0 || p.y < ground)) {
    if (!p.grounded && p.vy <= 0) events.push({ type: 'land', by: p.id, speed: -falling });
    p.y = ground;
    if (p.vy <= 0) { p.vy = 0; p.grounded = true; }
  } else if (p.grounded && p.y > ground) {
    p.grounded = false; p.vy = 0;
  }

  if (p.grounded && Math.hypot(p.vx, p.vz) > MOVE.runSpeed * 0.65) {
    p.stride += Math.hypot(p.vx, p.vz) * TICK;
    if (p.stride >= MOVE.footstepEvery) { p.stride -= MOVE.footstepEvery; events.push({ type: 'step', by: p.id }); }
  }
}

function approach(v: number, to: number, by: number): number {
  return v < to ? Math.min(to, v + by) : Math.max(to, v - by);
}

function separate(world: World, p: Player): void {
  const min = BODY.radius * 2;
  for (const o of world.players) {
    if (o === p || !o.alive || Math.abs(o.y - p.y) > 1.6) continue;
    const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz);
    if (d >= min || d === 0) continue;
    p.x += (dx / d) * (min - d); p.z += (dz / d) * (min - d);
  }
}

/** Push the player's circle out of every cell too tall to step onto, deepest overlap first. */
function collide(map: GameMap, p: Player): void {
  const r = BODY.radius;
  for (let pass = 0; pass < 4; pass++) {
    let depth = 1e-9, nx = 0, nz = 0;
    for (let cz = Math.floor((p.z - r) / CELL); cz <= Math.floor((p.z + r) / CELL); cz++) {
      for (let cx = Math.floor((p.x - r) / CELL); cx <= Math.floor((p.x + r) / CELL); cx++) {
        if (cellHeight(map, cx, cz) <= p.y + MOVE.stepUp) continue;
        const x0 = cx * CELL, z0 = cz * CELL;
        const qx = Math.min(x0 + CELL, Math.max(x0, p.x)), qz = Math.min(z0 + CELL, Math.max(z0, p.z));
        const dx = p.x - qx, dz = p.z - qz, d = Math.hypot(dx, dz);
        if (d > 0) {
          if (r - d > depth) { depth = r - d; nx = dx / d; nz = dz / d; }
        } else { // centre is inside the cell: leave by the nearest side
          const sides: [number, number, number][] = [
            [p.x - x0, -1, 0], [x0 + CELL - p.x, 1, 0], [p.z - z0, 0, -1], [z0 + CELL - p.z, 0, 1],
          ];
          sides.sort((a, b) => a[0] - b[0]);
          if (sides[0][0] + r > depth) { depth = sides[0][0] + r; nx = sides[0][1]; nz = sides[0][2]; }
        }
      }
    }
    if (!nx && !nz) return;
    p.x += nx * depth; p.z += nz * depth;
    const into = p.vx * nx + p.vz * nz;
    if (into < 0) { p.vx -= into * nx; p.vz -= into * nz; }
  }
}

function groundUnder(map: GameMap, p: Player): number {
  const r = BODY.radius - 1e-4;
  let ground = 0;
  for (let cz = Math.floor((p.z - r) / CELL); cz <= Math.floor((p.z + r) / CELL); cz++) {
    for (let cx = Math.floor((p.x - r) / CELL); cx <= Math.floor((p.x + r) / CELL); cx++) {
      const h = cellHeight(map, cx, cz);
      if (h <= ground || h > p.y + MOVE.stepUp) continue;
      const qx = Math.min((cx + 1) * CELL, Math.max(cx * CELL, p.x)), qz = Math.min((cz + 1) * CELL, Math.max(cz * CELL, p.z));
      if (Math.hypot(p.x - qx, p.z - qz) < r) ground = h;
    }
  }
  return ground;
}

function useWeapon(world: World, p: Player, cmd: Command, events: GameEvent[]): void {
  const pressed = cmd.fire && !p.fireHeld;
  p.fireHeld = cmd.fire;
  p.equipping = Math.max(0, p.equipping - TICK);
  // Keep up to one tick of debt so the average fire rate is exact at any tick rate.
  p.cooldown = Math.max(-TICK, p.cooldown - TICK);
  p.sinceShot += TICK;

  if (cmd.slot >= 0 && cmd.slot < WEAPONS.length && cmd.slot !== p.slot) {
    p.slot = cmd.slot; p.reloading = 0; p.heat = 0; p.cooldown = 0; p.equipping = weaponOf(p).equip;
    events.push({ type: 'equip', by: p.id, slot: p.slot });
  }
  const w = weaponOf(p);
  if (p.sinceShot > w.interval * 1.3) p.heat = Math.max(0, p.heat - TICK * (6 + p.heat * 5));

  if (p.reloading > 0) {
    p.reloading -= TICK;
    if (p.reloading > 0) return;
    p.reloading = 0; p.ammo[p.slot] = w.mag;
    events.push({ type: 'reloaded', by: p.id });
  }
  if (p.equipping > 0) return;
  const empty = p.ammo[p.slot] === 0;
  if ((cmd.reload && p.ammo[p.slot] < w.mag) || (empty && p.sinceShot > 0.25)) {
    if (empty && pressed) events.push({ type: 'dry', by: p.id });
    p.reloading = w.reload;
    events.push({ type: 'reload', by: p.id });
    return;
  }
  if (empty || p.cooldown > 0 || !(w.auto ? cmd.fire : pressed)) return;

  shoot(world, p, w, events);
  p.cooldown += w.interval;
  p.ammo[p.slot]--;
  p.heat++;
  p.sinceShot = 0;
}

function shoot(world: World, p: Player, w: WeaponDef, events: GameEvent[]): void {
  const kick = recoil(w, p.heat);
  const cone = spreadOf(p) * random(p), turn = random(p) * Math.PI * 2;
  const yaw = p.yaw - (kick.right + Math.cos(turn) * cone) * DEG;
  const pitch = p.pitch + (kick.up + Math.sin(turn) * cone) * DEG;
  const dx = -Math.sin(yaw) * Math.cos(pitch), dy = Math.sin(pitch), dz = -Math.cos(yaw) * Math.cos(pitch);
  const ox = p.x, oy = p.y + eyeHeight(p), oz = p.z;

  const wall = raycastMap(world.map, ox, oy, oz, dx, dy, dz, w.range);
  let best = wall ? wall.t : w.range;
  let victim: Player | null = null, zone: Zone = 'body';
  for (const o of world.players) {
    if (o === p || !o.alive) continue;
    const head = o.y + eyeHeight(o) + BODY.headAboveEye;
    const th = raySphere(ox - o.x, oy - head, oz - o.z, dx, dy, dz, BODY.headRadius);
    const tb = rayCapsule(ox - o.x, oy, oz - o.z, dx, dy, dz, BODY.bodyRadius, o.y, head - BODY.headRadius);
    if (th < best) { best = th; victim = o; zone = 'head'; }
    if (tb < best) { best = tb; victim = o; zone = 'body'; }
  }
  const x = ox + dx * best, y = oy + dy * best, z = oz + dz * best;
  events.push({
    type: 'shot', by: p.id, slot: p.slot, dx, dy, dz, x, y, z,
    surface: victim || !wall ? null : { nx: wall.nx, ny: wall.ny, nz: wall.nz },
  });
  if (!victim) return;
  const damage = w.damage * (zone === 'head' ? w.headMult : 1);
  victim.hp = Math.max(0, victim.hp - damage);
  const killed = victim.hp === 0;
  if (killed) { victim.alive = false; victim.respawnIn = TARGET_RESPAWN; }
  events.push({ type: 'hit', by: p.id, target: victim.id, zone, damage, killed, x, y, z });
}

/** Distance to a sphere at the origin, Infinity on a miss. */
function raySphere(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, r: number): number {
  const b = ox * dx + oy * dy + oz * dz, disc = b * b - (ox * ox + oy * oy + oz * oz - r * r);
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : Infinity;
}

/** Vertical capsule on the y axis whose ends touch y0 and y1. */
function rayCapsule(
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, r: number, y0: number, y1: number,
): number {
  const lo = y0 + r, hi = y1 - r;
  const a = dx * dx + dz * dz, b = ox * dx + oz * dz, disc = b * b - a * (ox * ox + oz * oz - r * r);
  if (a > 1e-9 && disc >= 0) {
    const t = (-b - Math.sqrt(disc)) / a, y = oy + dy * t;
    if (t >= 0 && y >= lo && y <= hi) return t;
  }
  return Math.min(raySphere(ox, oy - lo, oz, dx, dy, dz, r), raySphere(ox, oy - hi, oz, dx, dy, dz, r));
}
