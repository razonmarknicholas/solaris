// The one function that advances the game. No DOM, no Three.js, no clock:
// the same code runs in the browser and on the dedicated server.
import { BODY, MOVE, SCOPE_TIME, TICK, damageAt, recoil } from './rules.ts';
import type { WeaponDef } from './rules.ts';
import type { GameMap } from './map.ts';
import { CELL, WALL_HEIGHT, cellHeight, raycastMap } from './map.ts';
import { hear, think } from './bots.ts';
import { inOwnZone, runMatch, runUse } from './match.ts';
import { SKILL } from './agents.ts';
import { enemies, hurt } from './combat.ts';
import { rayBarrier } from './sight.ts';
import { cast, predictable, pushOffBarriers, runFields, runStatus } from './skills.ts';
import { buy, dropGun, hold, runDrops } from './shop.ts';
import { DEG, IDLE, eyeHeight, random, spreadOf, weaponOf } from './state.ts';
import type { Command, GameEvent, Player, World, Zone } from './state.ts';

export * from './state.ts';

/** Where a target stands for the purpose of being shot. */
export type Ghost = Pick<Player, 'x' | 'y' | 'z' | 'crouch'>;
export interface Context {
  /** Running ahead of the server on a client: only this player's own body changes, nobody gets hurt. */
  predict?: boolean;
  /** Lag compensation: where `target` was at server tick `at`. */
  ghost?: (target: Player, at: number) => Ghost;
}

/**
 * Advance the world by one tick. Humans without a command stand still. The server may pass a list instead:
 * empty when a player's commands are late, several when they catch up.
 */
export function step(world: World, commands: ReadonlyMap<number, Command | readonly Command[]>, ctx: Context = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (const p of world.players) {
    if (!p.alive) {
      if (world.match) continue; // back next round
      p.respawnIn -= TICK;
      if (p.respawnIn <= 0) { p.alive = true; p.hp = p.maxHp; events.push({ type: 'respawn', by: p.id }); }
      continue;
    }
    if (p.kind === 'target') act(world, p, targetCommand(world, p), events, ctx);
    else if (p.kind === 'bot') act(world, p, think(world, p), events, ctx);
    else {
      const given = commands.get(p.id) ?? { ...IDLE, yaw: p.yaw, pitch: p.pitch };
      for (const c of Array.isArray(given) ? given as readonly Command[] : [given as Command]) if (p.alive) act(world, p, sanitize(c), events, ctx);
    }
  }
  runFields(world, events);
  if (world.match) { hear(world, events); runMatch(world, events); }
  world.tick++;
  return events;
}

/** One tick of one player. A client runs exactly this for its own player while it waits for the server. */
export function act(world: World, p: Player, cmd: Command, events: GameEvent[], ctx: Context = {}): void {
  if (world.match?.phase === 'prep') cmd.fire = false;
  if (p.using > 0) { cmd.moveX = cmd.moveY = 0; cmd.jump = cmd.fire = cmd.reload = cmd.drop = false; cmd.slot = -1; }
  if (cmd.buy >= 0) buy(world, p, cmd.buy, events);
  p.yaw = cmd.yaw;
  p.pitch = cmd.pitch;
  runStatus(p);
  if (cmd.cast && !(ctx.predict && !predictable(p, cmd.cast))) cast(world, p, cmd.cast, cmd.moveX, cmd.moveY, events);
  move(world, p, cmd, events);
  if (p.kind !== 'target') useWeapon(world, p, cmd, events, ctx);
  if (world.match) {
    if (cmd.drop && !ctx.predict) dropGun(world, p, 1.8, events);
    runUse(world, p, cmd.use, events, ctx.predict);
    if (!ctx.predict) runDrops(world, p, cmd.use && !p.useHeld && p.using === 0, events);
    p.useHeld = cmd.use;
  }
}

/** Commands come from other people's machines, so never trust the numbers. */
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
  top *= 1 - 0.5 * p.scope;
  if (p.stun > 0) top *= SKILL.shock.slow;
  if (p.rush > 0) top *= SKILL.overdrive.speed;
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
  const speed = Math.hypot(p.vx, p.vz), cap = MOVE.runSpeed * (p.rush > 0 ? 1.3 : 1.06);
  if (p.dash > 0) {
    p.dash -= TICK;
    // Leave the dash at running speed instead of flying on.
    const v = p.dash > 0 ? SKILL.dash.speed : MOVE.runSpeed;
    p.vx = p.dashX * v; p.vz = p.dashZ * v;
  } else if (speed > cap) { p.vx *= cap / speed; p.vz *= cap / speed; }

  p.jumpBuffer = cmd.jump && !p.jumpHeld ? MOVE.jumpBuffer : p.jumpBuffer - TICK;
  p.jumpHeld = cmd.jump;
  if (p.grounded && p.jumpBuffer > 0) {
    p.vy = MOVE.jumpSpeed; p.grounded = false; p.jumpBuffer = 0;
    events.push({ type: 'jump', by: p.id });
  }

  p.x += p.vx * TICK; p.z += p.vz * TICK;
  separate(world, p);
  pushOffBarriers(world, p);
  collide(world, p);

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
    if (o === p || !o.alive || (p.team >= 0 && o.team === p.team) || Math.abs(o.y - p.y) > 1.6) continue;
    const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz);
    if (d >= min || d === 0) continue;
    p.x += (dx / d) * (min - d); p.z += (dz / d) * (min - d);
  }
}

/** Push the player's circle out of every cell too tall to step onto, deepest overlap first. */
function collide(world: World, p: Player): void {
  const r = BODY.radius, fenced = world.match?.phase === 'prep';
  for (let pass = 0; pass < 4; pass++) {
    let depth = 1e-9, nx = 0, nz = 0;
    for (let cz = Math.floor((p.z - r) / CELL); cz <= Math.floor((p.z + r) / CELL); cz++) {
      for (let cx = Math.floor((p.x - r) / CELL); cx <= Math.floor((p.x + r) / CELL); cx++) {
        const height = fenced && !inOwnZone(world, p, cx, cz) ? WALL_HEIGHT : cellHeight(world.map, cx, cz);
        if (height <= p.y + MOVE.stepUp) continue;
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

function useWeapon(world: World, p: Player, cmd: Command, events: GameEvent[], ctx: Context): void {
  const pressed = cmd.fire && !p.fireHeld;
  p.fireHeld = cmd.fire;
  p.equipping = Math.max(0, p.equipping - TICK);
  // Keep up to one tick of debt so the average fire rate is exact at any tick rate.
  p.cooldown = Math.max(-TICK, p.cooldown - TICK);
  p.sinceShot += TICK;

  if ((cmd.slot === 0 || cmd.slot === 1) && cmd.slot !== p.slot && p.guns[cmd.slot] >= 0) hold(p, cmd.slot, events);
  const w = weaponOf(p);
  if (p.sinceShot > w.interval * 1.3) p.heat = Math.max(0, p.heat - TICK * (6 + p.heat * 5));
  p.scope = approach(p.scope, w.zoom && cmd.aim && p.reloading <= 0 && p.equipping <= 0 ? 1 : 0, TICK / SCOPE_TIME);

  if (p.reloading > 0) {
    p.reloading -= TICK * (p.rush > 0 ? 2 : 1);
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

  // The server alone knows where bullets land; sharing its dice would let a cheat remove the spread.
  if (ctx.predict) events.push({ type: 'shot', by: p.id, weapon: p.guns[p.slot], pellet: 0, dx: 0, dy: 0, dz: 0, x: 0, y: 0, z: 0, surface: null });
  else shoot(world, p, w, events, ctx.ghost && cmd.at !== undefined ? (o) => ctx.ghost!(o, cmd.at!) : (o) => o);
  p.cooldown += w.interval;
  p.ammo[p.slot]--;
  p.heat++;
  p.sinceShot = 0;
}

function shoot(world: World, p: Player, w: WeaponDef, events: GameEvent[], ghost: (o: Player) => Ghost): void {
  const kick = recoil(w, p.heat), weapon = p.guns[p.slot];
  const ox = p.x, oy = p.y + eyeHeight(p), oz = p.z;
  /** Pellets that land on the same player count as one hit. */
  const struck = new Map<Player, { zone: Zone; damage: number; x: number; y: number; z: number }>();

  for (let pellet = 0; pellet < w.pellets; pellet++) {
    const cone = spreadOf(p) * random(p), turn = random(p) * Math.PI * 2;
    const yaw = p.yaw - (kick.right + Math.cos(turn) * cone) * DEG;
    const pitch = p.pitch + (kick.up + Math.sin(turn) * cone) * DEG;
    const dx = -Math.sin(yaw) * Math.cos(pitch), dy = Math.sin(pitch), dz = -Math.cos(yaw) * Math.cos(pitch);
    const wall = raycastMap(world.map, ox, oy, oz, dx, dy, dz, w.range);
    const shield = rayBarrier(world, ox, oy, oz, dx, dy, dz, wall ? wall.t : w.range);
    let best = shield ? shield.t : wall ? wall.t : w.range;
    let victim: Player | null = null, zone: Zone = 'body';
    for (const o of world.players) {
      // Bullets pass through teammates, so there is no friendly fire and no blocking.
      if (!o.alive || !enemies(p, o)) continue;
      const g = ghost(o), head = g.y + eyeHeight(g) + BODY.headAboveEye;
      const th = raySphere(ox - g.x, oy - head, oz - g.z, dx, dy, dz, BODY.headRadius);
      const tb = rayCapsule(ox - g.x, oy, oz - g.z, dx, dy, dz, BODY.bodyRadius, g.y, head - BODY.headRadius);
      if (th < best) { best = th; victim = o; zone = 'head'; }
      if (tb < best) { best = tb; victim = o; zone = 'body'; }
    }
    const x = ox + dx * best, y = oy + dy * best, z = oz + dz * best;
    events.push({
      type: 'shot', by: p.id, weapon, pellet, dx, dy, dz, x, y, z,
      surface: victim || shield || !wall ? null : { nx: wall.nx, ny: wall.ny, nz: wall.nz },
    });
    if (shield && !victim) shield.field.hp -= damageAt(w, best);
    if (!victim) continue;
    const damage = damageAt(w, best) * (zone === 'head' ? w.headMult : 1), sum = struck.get(victim);
    if (!sum) struck.set(victim, { zone, damage, x, y, z });
    else { sum.damage += damage; if (zone === 'head') sum.zone = 'head'; }
  }

  for (const [victim, hit] of struck) hurt(world, p, victim, hit.damage, w.name, hit.zone, hit, events);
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
