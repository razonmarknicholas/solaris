// The shape of the game state, and small questions about it. Everything here is plain data,
// so it can be copied, sent over a network and replayed.
import { BODY, MOVE, TARGET_HP, WEAPONS } from './rules.ts';
import type { WeaponDef } from './rules.ts';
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
  /** Hold to plant or defuse. */
  use: boolean;
  /** Weapon slot to switch to, or -1. */
  slot: number;
}

export const IDLE: Command = {
  moveX: 0, moveY: 0, yaw: 0, pitch: 0, jump: false, crouch: false, walk: false, fire: false, reload: false, use: false, slot: -1,
};

/** Plain data only, so state can be copied, sent and replayed. */
export interface Player {
  id: number;
  kind: 'human' | 'bot' | 'target';
  name: string;
  /** 0 or 1 in a match, -1 on the range. */
  team: number;
  kills: number; deaths: number;
  /** Seconds spent planting or defusing without letting go. */
  using: number;
  mind: Mind | null;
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

/** What a bot remembers between ticks. */
export interface Mind {
  goal: number; via: number;
  yaw: number; pitch: number;
  foe: number; visible: boolean; seenFor: number; lostFor: number;
  errX: number; errY: number; errLeft: number;
  burst: number; pause: number; strafe: number;
  heardYaw: number; heardFor: number;
  /** Seconds spent holding the current spot. */
  settled: number;
}

export type Phase = 'prep' | 'live' | 'planted' | 'ended' | 'over';
export type Reason = 'elimination' | 'time' | 'exploded' | 'defused';
export type Site = 'A' | 'B';

export interface Match {
  phase: Phase;
  /** Seconds left in this phase. While planted, this is the fuse. */
  timeLeft: number;
  round: number;
  score: [number, number];
  /** Which team attacks this half. */
  attackers: number;
  flare: { state: 'carried' | 'dropped' | 'planted' | 'defused' | 'exploded'; carrier: number; x: number; z: number; site: Site };
  winner: number;
  reason: Reason;
  /** The attacking bots' plan, and when they leave their waiting spots. */
  plan: { site: Site; go: number };
  /** The site where defenders last saw attackers. */
  alert: Site | null;
  skill: number;
  rng: number;
}

export interface World { tick: number; map: GameMap; players: Player[]; match: Match | null }

export type Zone = 'head' | 'body';
export type GameEvent =
  | { type: 'shot'; by: number; slot: number; dx: number; dy: number; dz: number; x: number; y: number; z: number;
      surface: { nx: number; ny: number; nz: number } | null }
  | { type: 'hit'; by: number; target: number; zone: Zone; damage: number; killed: boolean; x: number; y: number; z: number }
  | { type: 'reload' | 'reloaded' | 'dry' | 'jump' | 'step' | 'respawn'; by: number }
  | { type: 'land'; by: number; speed: number }
  | { type: 'equip'; by: number; slot: number }
  | { type: 'pickup' | 'drop' | 'planting' | 'defusing' | 'planted' | 'defused'; by: number }
  | { type: 'exploded'; by: number; x: number; z: number }
  | { type: 'round'; by: number }
  | { type: 'live'; by: number }
  | { type: 'round-end'; by: number; winner: number; reason: Reason }
  | { type: 'match-end'; by: number; winner: number };

export const DEG = Math.PI / 180;

export function makePlayer(id: number, kind: Player['kind'], x: number, z: number): Player {
  return {
    id, kind, name: '', team: -1, kills: 0, deaths: 0, using: 0, mind: null, x, y: 0, z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouch: 0,
    hp: TARGET_HP, maxHp: TARGET_HP, alive: true, respawnIn: 0, slot: 0, ammo: WEAPONS.map((w) => w.mag),
    cooldown: 0, reloading: 0, equipping: 0, heat: 0, sinceShot: 9, jumpBuffer: 0, jumpHeld: false, fireHeld: false,
    stride: 0, rng: (0x9e3779b9 * (id + 1)) >>> 0,
  };
}

export function createWorld(map: GameMap): World {
  const players = [makePlayer(0, 'human', map.spawn.x, map.spawn.z)];
  map.targets.forEach((s, i) => players.push(makePlayer(i + 1, 'target', s.x, s.z)));
  return { tick: 0, map, players, match: null };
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

export function random(p: { rng: number }): number { // mulberry32
  p.rng = (p.rng + 0x6d2b79f5) >>> 0;
  let t = p.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
