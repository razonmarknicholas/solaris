// The shape of the game state, and small questions about it. Everything here is plain data,
// so it can be copied, sent over a network and replayed.
import { BODY, MOVE, PISTOL, PLAYER_HP, TARGET_HP, WEAPONS } from './rules.ts';
import type { WeaponDef } from './rules.ts';
import type { GameMap } from './map.ts';
import type { SkillKind } from './agents.ts';
import { SKILL, ULT_COST } from './agents.ts';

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
  /** Hold to look through a scope. */
  aim: boolean;
  /** Throw the main gun on the ground for a teammate. */
  drop: boolean;
  /** Slot to switch to: 0 main gun, 1 pistol, or -1. */
  slot: number;
  /** Index into SHOP to buy, or to sell back if bought this round. -1 for nothing. */
  buy: number;
  /** Skill to use this tick: 1 Q, 2 E, 3 X, or 0. */
  cast: number;
  /** Online only: the server tick this player was seeing other people at, for lag compensation. */
  at?: number;
}

export const IDLE: Command = {
  moveX: 0, moveY: 0, yaw: 0, pitch: 0, jump: false, crouch: false, walk: false, fire: false, reload: false, use: false, aim: false, drop: false, slot: -1, buy: -1, cast: 0,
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
  /** What each slot holds, as indexes into WEAPONS. Slot 0 is -1 when empty. */
  guns: [number, number];
  ammo: [number, number];
  shield: number;
  credits: number;
  /** What this round's purchases replaced, so they can be undone. Null means nothing to undo. */
  receipt: { gun: { had: number; ammo: number; paid: number } | null; shield: { had: number; paid: number } | null; skill: { paid: number } | null };
  /** Index into AGENTS. */
  agent: number;
  /** Q and E uses left. */
  charges: [number, number];
  ult: number;
  /** Seconds left of each effect. `revealed` is seen by the other team through walls. */
  blind: number; stun: number; dark: number; revealed: number; rush: number;
  /** Health still to be restored by Mend. */
  regen: number;
  dash: number; dashX: number; dashZ: number;
  /** 0 from the hip, 1 fully scoped. */
  scope: number;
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
  useHeld: boolean;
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
  /** A skill about to be used, and where to look first. */
  casting: { slot: number; yaw: number; pitch: number; left: number } | null;
  /** Seconds until the bot considers skills again. */
  think: number;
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
  /** Rounds each team has lost in a row. */
  losses: [number, number];
  /** Guns lying on the ground. `wait` stops whoever threw one from picking it straight up. */
  drops: { weapon: number; ammo: number; x: number; z: number; wait: number }[];
  /** The attacking bots' plan, and when they leave their waiting spots. */
  plan: { site: Site; go: number };
  /** The site where defenders last saw attackers. */
  alert: Site | null;
  skill: number;
  rng: number;
}

/** Something a skill put in the world. Before it is `live` it is in flight or arming. */
export interface Field {
  id: number; kind: SkillKind; by: number; team: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  live: boolean; left: number;
  /** Barriers only: remaining strength and the two ends. */
  hp: number; ax: number; az: number; bx: number; bz: number;
}

export interface World { tick: number; map: GameMap; players: Player[]; fields: Field[]; nextField: number; match: Match | null }

export type Zone = 'head' | 'body';
export type GameEvent =
  | { type: 'shot'; by: number; weapon: number; pellet: number; dx: number; dy: number; dz: number; x: number; y: number; z: number;
      surface: { nx: number; ny: number; nz: number } | null }
  | { type: 'hit'; by: number; target: number; cause: string; zone: Zone; damage: number; killed: boolean; x: number; y: number; z: number }
  | { type: 'reload' | 'reloaded' | 'dry' | 'jump' | 'step' | 'respawn'; by: number }
  | { type: 'cast'; by: number; kind: SkillKind; slot: number }
  | { type: 'burst'; by: number; kind: SkillKind; x: number; y: number; z: number }
  | { type: 'broken'; by: number; x: number; z: number }
  | { type: 'revived'; by: number }
  | { type: 'land'; by: number; speed: number }
  | { type: 'equip'; by: number; weapon: number }
  | { type: 'bought' | 'sold' | 'refused' | 'gun-taken'; by: number; skill?: SkillKind }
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
    hp: kind === 'target' ? TARGET_HP : PLAYER_HP, maxHp: kind === 'target' ? TARGET_HP : PLAYER_HP, alive: true, respawnIn: 0,
    slot: 0, guns: [0, PISTOL], ammo: [WEAPONS[0].mag, WEAPONS[PISTOL].mag], shield: 0, credits: 0, receipt: { gun: null, shield: null, skill: null }, scope: 0,
    agent: 0, charges: [1, 1], ult: ULT_COST, blind: 0, stun: 0, dark: 0, revealed: 0, rush: 0, regen: 0, dash: 0, dashX: 0, dashZ: 0,
    cooldown: 0, reloading: 0, equipping: 0, heat: 0, sinceShot: 9, jumpBuffer: 0, jumpHeld: false, fireHeld: false, useHeld: false,
    stride: 0, rng: (0x9e3779b9 * (id + 1)) >>> 0,
  };
}

export function createWorld(map: GameMap): World {
  const players = [makePlayer(0, 'human', map.spawn.x, map.spawn.z)];
  map.targets.forEach((s, i) => players.push(makePlayer(i + 1, 'target', s.x, s.z)));
  return { tick: 0, map, players, fields: [], nextField: 1, match: null };
}

export const eyeHeight = (p: { crouch: number }): number => BODY.eyeStand + (BODY.eyeCrouch - BODY.eyeStand) * p.crouch;
export const weaponOf = (p: Player): WeaponDef => WEAPONS[p.guns[p.slot]];

export function refill(p: Player): void {
  p.ammo = [p.guns[0] < 0 ? 0 : WEAPONS[p.guns[0]].mag, WEAPONS[p.guns[1]].mag];
}

/** Current cone half-angle in degrees. The crosshair draws exactly this. */
export function spreadOf(p: Player): number {
  const s = weaponOf(p).spread;
  let deg = s.base + (s.scoped - s.base) * p.scope + s.perShot * Math.min(p.heat, s.maxShots);
  // The first quarter of run speed is free, so a counter-strafe is accurate as soon as it bites.
  const pace = Math.hypot(p.vx, p.vz) / MOVE.runSpeed;
  deg += s.move * Math.min(1, Math.max(0, (pace - 0.25) / 0.75));
  if (!p.grounded) deg += s.air;
  else deg *= 1 + (s.crouchScale - 1) * p.crouch;
  if (p.stun > 0) deg += SKILL.shock.spread;
  return deg;
}

export function random(p: { rng: number }): number { // mulberry32
  p.rng = (p.rng + 0x6d2b79f5) >>> 0;
  let t = p.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
