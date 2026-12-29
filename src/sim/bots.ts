// Computer players. A bot only ever produces a Command, so it obeys exactly the rules a person does.
import { MATCH, MOVE, SKILLS, TICK, recoil } from './rules.ts';
import { CELL, cellAt } from './map.ts';
import type { GameMap } from './map.ts';
import { DEG, IDLE, eyeHeight, random, weaponOf } from './state.ts';
import type { Command, GameEvent, Mind, Player, Site, World } from './state.ts';
import { AGENTS, SKILL } from './agents.ts';
import { fallenNear, ready, skillOf } from './skills.ts';
import { canSee, chestY, clear, headY } from './sight.ts';
import { isAttacker, useAction } from './match.ts';

// --- finding the way ----------------------------------------------------------------------------

/** Steps to one goal cell from every cell, -1 where unreachable. Derived from the map, so it is cached and not state. */
const fields = new WeakMap<GameMap, Map<number, Int16Array>>();
export function distances(map: GameMap, goal: number): Int16Array {
  let byGoal = fields.get(map);
  if (!byGoal) fields.set(map, (byGoal = new Map()));
  let d = byGoal.get(goal);
  if (d) return d;
  d = new Int16Array(map.heights.length).fill(-1);
  const queue = [goal];
  d[goal] = 0;
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    // The border is always wall, so neighbours of an open cell are always inside the grid.
    for (const n of [c - 1, c + 1, c - map.width, c + map.width]) {
      // Bots walk, so they use steps but never jump onto crates.
      if (d[n] < 0 && map.heights[n] < 1 && map.cells[n] !== 'h' && Math.abs(map.heights[n] - map.heights[c]) <= MOVE.stepUp) { d[n] = d[c] + 1; queue.push(n); }
    }
  }
  byGoal.set(goal, d);
  return d;
}

function nextCell(map: GameMap, from: number, goal: number): number {
  const d = distances(map, goal), w = map.width;
  let best = from, score = d[from] < 0 ? Infinity : d[from];
  for (const n of [from - 1, from + 1, from - w, from + w]) if (d[n] >= 0 && d[n] < score) { score = d[n]; best = n; }
  for (const [sx, sz] of [[-1, -w], [1, -w], [-1, w], [1, w]]) {
    const n = from + sx + sz;
    // Cut a corner only when both cells beside it are open.
    if (d[n] >= 0 && d[n] < score && d[from + sx] >= 0 && d[from + sz] >= 0) { score = d[n]; best = n; }
  }
  return best;
}

const centre = (map: GameMap, c: number) => ({ x: ((c % map.width) + 0.5) * CELL, z: (Math.floor(c / map.width) + 0.5) * CELL });
const siteCells = (map: GameMap, s: Site): number[] => [...map.cells].flatMap((ch, i) => (ch === s ? [i] : []));
const yawTo = (dx: number, dz: number): number => Math.atan2(-dx, -dz);
const wrap = (a: number): number => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

// --- round plan ---------------------------------------------------------------------------------

export const newMind = (yaw: number): Mind => ({
  goal: -1, via: -1, yaw, pitch: 0, foe: -1, visible: false, seenFor: 0, lostFor: 9, errX: 0, errY: 0, errLeft: 0,
  burst: 0, pause: 0, strafe: 1, heardYaw: 0, heardFor: 0, settled: 0, casting: null, think: 1,
});

/** Good spots for holding a site: close to it, and beside something solid. */
function holds(map: GameMap, s: Site): number[] {
  const cells = siteCells(map, s), d = distances(map, cells[Math.floor(cells.length / 2)]);
  const solid = (c: number) => map.heights[c] >= 1;
  return [...d.keys()].filter((c) => d[c] >= 0 && d[c] <= 6 && map.cells[c] !== 'n' && [c - 1, c + 1, c - map.width, c + map.width].some(solid));
}

const WING = 2, LATE = 8;

export function planRound(world: World): void {
  const m = world.match!, map = world.map, pick = <T>(list: readonly T[]): T => list[Math.floor(random(m) * list.length)];
  m.plan = { site: random(m) < 0.5 ? 'A' : 'B', go: MATCH.round - 14 - random(m) * 12 };
  const posts: (Site | 'mid')[] = ['A', 'B', 'mid', 'A', 'B'];
  let seat = 0, wing = 0;
  const quiet = m.plan.site === 'A' ? map.lanes.B : map.lanes.A;
  for (const p of world.players) {
    if (!p.mind) { if (!isAttacker(world, p)) seat++; continue; }
    if (isAttacker(world, p)) {
      // The main group takes the site; the wing threatens the other side first and arrives late.
      const lurks = m.flare.carrier !== p.id && wing < WING && p.id % MATCH.teamSize >= 2;
      if (lurks) wing++;
      p.mind.via = pick(lurks ? quiet : map.lanes[m.plan.site]);
      p.mind.goal = pick(m.flare.carrier === p.id ? siteCells(map, m.plan.site) : holds(map, m.plan.site));
    } else {
      const post = posts[seat++];
      p.mind.goal = post === 'mid' ? pick([map.lanes.A.at(-1)!, map.lanes.B.at(-1)!]) : pick(holds(map, post));
    }
  }
}

// --- senses -------------------------------------------------------------------------------------

function look(world: World, p: Player, mind: Mind): void {
  let best = Infinity, foe = -1;
  for (const o of world.players) {
    if (!o.alive || o.team === p.team) continue;
    const dx = o.x - p.x, dz = o.z - p.z, d = Math.hypot(dx, dz);
    const inView = d < 2.5 || Math.abs(wrap(yawTo(dx, dz) - p.yaw)) < 62 * DEG;
    if (d < best && inView && canSee(world, p, o)) { best = d; foe = o.id; }
  }
  mind.visible = foe >= 0;
  if (foe >= 0) {
    if (foe !== mind.foe) { mind.foe = foe; mind.seenFor = 0; mind.errLeft = 0; }
    const m = world.match!;
    if (!isAttacker(world, p)) {
      const o = world.players[foe], c = cellAt(world.map, o.x, o.z);
      const to = (s: Site) => distances(world.map, siteCells(world.map, s)[0])[c];
      m.alert = to('A') < to('B') ? 'A' : 'B';
    }
  }
}

/** Shots and running feet turn heads. Walking and crouching are silent, as for people. */
export function hear(world: World, events: readonly GameEvent[]): void {
  for (const e of events) {
    const range = e.type === 'shot' ? 30 : e.type === 'step' || e.type === 'land' ? 12 : 0;
    if (!range) continue;
    const src = world.players[e.by];
    for (const p of world.players) {
      if (!p.mind || !p.alive || p.team === src.team || Math.hypot(src.x - p.x, src.z - p.z) > range) continue;
      p.mind.heardYaw = yawTo(src.x - p.x, src.z - p.z); p.mind.heardFor = 1.6;
    }
  }
}

// --- decisions ----------------------------------------------------------------------------------

function nearestBot(world: World, team: number, x: number, z: number): number {
  let best = Infinity, id = -1;
  const d = distances(world.map, cellAt(world.map, x, z));
  for (const p of world.players) {
    const steps = p.mind && p.alive && p.team === team ? d[cellAt(world.map, p.x, p.z)] : -1;
    if (steps >= 0 && steps < best) { best = steps; id = p.id; }
  }
  return id;
}

/** Where to stand right now, and whether to walk right up to that point. */
function destination(world: World, p: Player, mind: Mind): { cell: number; x?: number; z?: number } {
  const m = world.match!, f = m.flare, flareCell = cellAt(world.map, f.x, f.z);
  const reachable = distances(world.map, mind.goal)[flareCell] >= 0;
  if (isAttacker(world, p)) {
    if (m.phase === 'live') {
      if (f.state === 'dropped' && reachable && nearestBot(world, p.team, f.x, f.z) === p.id) return { cell: flareCell, x: f.x, z: f.z };
      if (f.carrier === p.id && world.map.cells[mind.goal] !== m.plan.site) {
        const cells = siteCells(world.map, m.plan.site);
        mind.goal = cells[Math.floor(random(p) * cells.length)];
      }
      if (mind.via >= 0) { // leave in a loose line, not as one block
        if (m.timeLeft < m.plan.go - (p.id % MATCH.teamSize) * 2.5 - (world.map.lanes[m.plan.site].includes(mind.via) ? 0 : LATE)) mind.via = -1;
        else return { cell: mind.via };
      }
    }
    return { cell: mind.goal };
  }
  if (m.phase === 'planted' && reachable) {
    // Gather before retaking: whoever is close waits a few seconds for the rest, unless time is short.
    const d = distances(world.map, flareCell), here = d[cellAt(world.map, p.x, p.z)];
    const late = world.players.some((o) => o.mind && o.alive && o.team === p.team && d[cellAt(world.map, o.x, o.z)] > here + 4);
    if (late && here > 5 && here < 10 && m.timeLeft > MATCH.fuse - 9) return { cell: cellAt(world.map, p.x, p.z) };
  }
  if (m.phase === 'planted' && reachable) return { cell: flareCell, x: f.x, z: f.z };
  // Only two players rotate. Sending more makes them arrive one by one into the whole attack.
  if (m.phase === 'live' && m.alert && p.id % MATCH.teamSize >= 3) {
    const cells = holds(world.map, m.alert);
    if (!cells.includes(mind.goal)) mind.goal = cells[Math.floor(random(p) * cells.length)];
  }
  return { cell: mind.goal };
}

/** Look a few cells along the way the other side would come from. */
function watchYaw(world: World, p: Player): number {
  const spawns = isAttacker(world, p) ? world.map.defendSpawns : world.map.attackSpawns;
  const goal = cellAt(world.map, spawns[0].x, spawns[0].z);
  let c = cellAt(world.map, p.x, p.z);
  for (let i = 0; i < 4; i++) c = nextCell(world.map, c, goal);
  const t = centre(world.map, c);
  return yawTo(t.x - p.x, t.z - p.z);
}

/** The furthest visible cell on the way the enemy would come from: a good place for almost any skill. */
function approach(world: World, p: Player, min: number, max: number): { x: number; z: number } | null {
  const spawns = isAttacker(world, p) ? world.map.defendSpawns : world.map.attackSpawns;
  const goal = cellAt(world.map, spawns[0].x, spawns[0].z);
  let c = cellAt(world.map, p.x, p.z), found: { x: number; z: number } | null = null;
  for (let i = 0; i < max; i++) {
    c = nextCell(world.map, c, goal);
    const t = centre(world.map, c);
    if (i >= min && clear(world, p, t.x, 0.4, t.z)) found = t;
  }
  return found;
}

/** Pitch that lands a throw `d` metres away on level ground. */
function lob(p: Player, d: number): number {
  let best = 0, miss = Infinity;
  for (let a = -0.6; a <= 0.7; a += 0.05) {
    const vy = Math.sin(a) * SKILL.throwSpeed + SKILL.throwLift, vx = Math.cos(a) * SKILL.throwSpeed, h = eyeHeight(p) - 0.1;
    const t = (vy + Math.sqrt(vy * vy + 2 * SKILL.gravity * h)) / SKILL.gravity, off = Math.abs(vx * t - d);
    if (off < miss) { miss = off; best = a; }
  }
  return best;
}

/** Decide whether now is a good moment for a skill. */
function consider(world: World, p: Player, mind: Mind): void {
  const m = world.match!, foe = mind.foe >= 0 && mind.visible ? world.players[mind.foe] : null;
  const attack = isAttacker(world, p), near = distances(world.map, siteCells(world.map, attack ? m.plan.site : m.alert ?? 'A')[0])[cellAt(world.map, p.x, p.z)];
  /** The team is about to enter a site, hold one it was seen at, or take one back. */
  const push = m.phase === 'live' ? (attack ? mind.via < 0 && near < 14 : !!m.alert && near < 9) : m.phase === 'planted' && near < 12;
  const at = (slot: number, x: number, y: number, z: number, pitch?: number) => {
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    mind.casting = { slot, yaw: yawTo(dx, dz), pitch: pitch ?? Math.atan2(y - p.y - eyeHeight(p), d), left: 0.8 };
  };
  const now = (slot: number) => { mind.casting = { slot, yaw: mind.yaw, pitch: mind.pitch, left: 0.8 }; };
  for (const slot of [3, 1, 2]) {
    if (!ready(world, p, slot)) continue;
    const kind = skillOf(p, slot).kind;
    if (kind === 'overdrive' && (foe || push)) return now(slot);
    if (kind === 'eclipse' && push) return now(slot);
    if (kind === 'revive' && !foe && fallenNear(world, p)) return now(slot);
    if (kind === 'sunfall' && foe && Math.hypot(foe.x - p.x, foe.z - p.z) > 7) return at(slot, foe.x, foe.y, foe.z);
    if (kind === 'dash' && foe && p.hp < 55) { mind.strafe = random(p) < 0.5 ? -1 : 1; return now(slot); }
    if (kind === 'mend' && !foe) {
      const mate = world.players.find((o) => o !== p && o.alive && o.team === p.team && o.hp < 60 && Math.hypot(o.x - p.x, o.z - p.z) < SKILL.mend.reach && clear(world, p, o.x, o.y + 1, o.z));
      if (mate) return at(slot, mate.x, mate.y + 1, mate.z);
      if (p.hp < 60) return now(slot);
    }
    if (foe || !push) continue;
    if (kind === 'smoke') {
      const t = approach(world, p, 3, 14);
      if (t) return at(slot, t.x, 0, t.z);
    }
    if (kind === 'fire' || kind === 'radar' || kind === 'shock' || kind === 'flash') {
      const t = approach(world, p, 2, 8);
      if (t) return at(slot, t.x, 0, t.z, lob(p, Math.hypot(t.x - p.x, t.z - p.z)));
    }
    if (kind === 'barrier' && mind.settled > 1) { mind.casting = { slot, yaw: watchYaw(world, p), pitch: 0, left: 0.8 }; return; }
  }
}

export function think(world: World, p: Player): Command {
  const mind = p.mind!, m = world.match!, skill = SKILLS[m.skill], cmd: Command = { ...IDLE };
  if ((world.tick + p.id) % 4 === 0) look(world, p, mind);
  if (mind.foe >= 0 && !world.players[mind.foe].alive) { mind.foe = -1; mind.visible = false; }
  if (mind.visible) { mind.seenFor += TICK; mind.lostFor = 0; } else if ((mind.lostFor += TICK) > 0.7) { mind.foe = -1; mind.seenFor = 0; }
  mind.heardFor -= TICK;

  if (m.phase !== 'prep' && (mind.think -= TICK) <= 0) { mind.think = 0.35 + random(p) * 0.6; if (!mind.casting && p.using === 0) consider(world, p, mind); }

  let wx = 0, wz = 0, wantYaw = mind.yaw, wantPitch = 0;
  const w = weaponOf(p);

  if (mind.foe >= 0) {
    const close = w.id === 'shotgun';
    const o = world.players[mind.foe], dx = o.x - p.x, dz = o.z - p.z, dist = Math.hypot(dx, dz);
    if ((mind.errLeft -= TICK) <= 0) {
      // Aim settles the longer the bot has been tracking.
      const size = (skill.error * (random(p) + 0.25)) / (1 + mind.seenFor * 1.6), turn = random(p) * Math.PI * 2;
      mind.errX = Math.cos(turn) * size * DEG; mind.errY = Math.sin(turn) * size * 0.6 * DEG; mind.errLeft = 0.28;
    }
    const head = (p.id * 7 + m.round * 3) % 10 < skill.head * 10;
    const y = head ? headY(o) : chestY(o);
    wantYaw = yawTo(dx, dz) + mind.errX;
    wantPitch = Math.atan2(y - (p.y + eyeHeight(p)), dist) + mind.errY;
    const onTarget = Math.abs(wrap(wantYaw - mind.yaw)) < 3 * DEG && Math.abs(wantPitch - mind.pitch) < 3 * DEG;
    mind.pause -= TICK;
    cmd.aim = w.zoom > 0;
    if (close && mind.visible && dist > 9) { wx = dx; wz = dz; } // a shotgun has to get near first
    else if (mind.visible && mind.seenFor > skill.react * (mind.settled > 1 ? 0.5 : 1) && mind.pause <= 0) {
      // Stand still to shoot, in short bursts, and sidestep between them.
      const still = Math.hypot(p.vx, p.vz) < MOVE.runSpeed * 0.3;
      if (!still) { wx = -p.vx; wz = -p.vz; }
      cmd.fire = onTarget && still && p.reloading <= 0 && (w.auto || !p.fireHeld) && (!w.zoom || p.scope === 1);
      if (cmd.fire && p.cooldown <= 0 && ++mind.burst >= (dist > 18 ? 3 : 6)) {
        mind.burst = 0; mind.pause = 0.3 + random(p) * 0.25; mind.strafe = random(p) < 0.5 ? -1 : 1;
      }
    } else if (mind.pause > 0) { wx = (-dz / dist) * mind.strafe; wz = (dx / dist) * mind.strafe; }
  } else {
    const to = destination(world, p, mind), here = cellAt(world.map, p.x, p.z);
    let tx: number, tz: number;
    if (here === to.cell) {
      const c = centre(world.map, to.cell);
      tx = to.x ?? c.x; tz = to.z ?? c.z;
    } else {
      const c = centre(world.map, nextCell(world.map, here, to.cell)), side = ((p.id % 3) - 1) * 0.45;
      tx = c.x + side; tz = c.z + side;
    }
    const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz), arrived = here === to.cell && d < 0.5;
    mind.settled = arrived ? mind.settled + TICK : 0; // someone holding an angle reacts faster
    if (arrived) wantYaw = watchYaw(world, p) + Math.sin(world.tick / 60 + p.id) * 0.35;
    else { wx = dx; wz = dz; wantYaw = yawTo(dx, dz); }
    if (mind.heardFor > 0) wantYaw = mind.heardYaw;
    const action = useAction(world, p);
    if (action === 'plant') cmd.use = arrived || p.using > 0;
    if (action === 'defuse') cmd.use = p.using > 0 || nearestBot(world, p.team, m.flare.x, m.flare.z) === p.id;
    if (p.ammo[p.slot] < w.mag * 0.4) cmd.reload = true;
  }

  // Get out of anything that burns, and shoot down a barrier that is in the way.
  const burning = world.fields.find((f) => (f.kind === 'fire' || f.kind === 'sunfall') && (f.team !== p.team || f.by === p.id) && Math.hypot(f.x - p.x, f.z - p.z) < SKILL[f.kind as 'fire' | 'sunfall'].radius + 0.4);
  if (burning && p.using === 0) { wx = p.x - burning.x + 0.01; wz = p.z - burning.z; cmd.fire = false; }
  const fence = mind.foe < 0 ? world.fields.find((f) => f.kind === 'barrier' && Math.hypot(f.x - p.x, f.z - p.z) < SKILL.barrier.half) : undefined;
  if (fence && (wx || wz) && Math.hypot(p.vx, p.vz) < 1.2) { wantYaw = yawTo(fence.x - p.x, fence.z - p.z); cmd.fire = w.auto || !p.fireHeld; }

  const act = mind.casting;
  if (act) {
    wantYaw = act.yaw; wantPitch = act.pitch; cmd.fire = cmd.use = false; wx = wz = 0;
    if ((act.left -= TICK) <= 0) mind.casting = null;
    else if (Math.abs(wrap(act.yaw - mind.yaw)) < 0.05 && Math.abs(act.pitch - mind.pitch) < 0.05) {
      cmd.cast = act.slot; mind.casting = null;
      if (AGENTS[p.agent].skills[act.slot - 1].kind === 'dash') { cmd.moveX = mind.strafe; cmd.yaw = mind.yaw; cmd.pitch = mind.pitch; return cmd; }
    }
  }

  const ease = Math.min(1, skill.turn * TICK);
  mind.yaw += wrap(wantYaw - mind.yaw) * ease;
  mind.pitch += (wantPitch - mind.pitch) * ease;
  const kick = recoil(w, p.heat);
  cmd.yaw = mind.yaw + kick.right * skill.recoil * DEG;
  cmd.pitch = mind.pitch - kick.up * skill.recoil * DEG;
  const len = Math.hypot(wx, wz);
  if (len > 0.05) {
    wx /= len; wz /= len;
    cmd.moveX = wx * Math.cos(cmd.yaw) - wz * Math.sin(cmd.yaw);
    cmd.moveY = -wx * Math.sin(cmd.yaw) - wz * Math.cos(cmd.yaw);
  }
  return cmd;
}
