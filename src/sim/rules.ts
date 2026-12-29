// Every gameplay number lives here. Units: metres, seconds, radians.

export const TICK_RATE = 64;
export const TICK = 1 / TICK_RATE;

export const MOVE = {
  runSpeed: 4.6,
  walkScale: 0.52,
  crouchScale: 0.45,
  accel: 12,
  airAccel: 1.6,
  friction: 7,
  /** Below this speed friction is linear, so stopping has a crisp end. */
  stopSpeed: 1.5,
  gravity: 15,
  jumpSpeed: 5.6,
  /** A jump pressed this long before landing still counts. */
  jumpBuffer: 0.1,
  stepUp: 0.35,
  crouchTime: 0.12,
  footstepEvery: 1.9,
} as const;

export const BODY = {
  radius: 0.34,
  eyeStand: 1.45,
  eyeCrouch: 0.98,
  /** Head centre sits this far above the eye line. */
  headAboveEye: 0.05,
  headRadius: 0.165,
  bodyRadius: 0.26,
} as const;

export const TARGET_HP = 150;
export const PLAYER_HP = 100;
export const TARGET_RESPAWN = 1.6;

export const MATCH = {
  teamSize: 5,
  /** First to this many rounds wins. At 6-6 the 13th round decides. */
  roundsToWin: 7,
  /** Sides swap after this many rounds. */
  half: 6,
  prep: 12,
  round: 115,
  plant: 3.2,
  defuse: 5,
  fuse: 40,
  /** Pause after a round is decided. */
  after: 5,
  reach: 1.5,
  blastRadius: 11,
} as const;

/** Bot difficulty: easy, normal, hard. */
export const SKILLS = [
  { react: 0.62, error: 5.2, turn: 6, recoil: 0.3, head: 0.1 },
  { react: 0.42, error: 3.2, turn: 9, recoil: 0.55, head: 0.22 },
  { react: 0.27, error: 1.9, turn: 13, recoil: 0.8, head: 0.42 },
] as const;

export interface WeaponDef {
  id: 'rifle' | 'pistol' | 'smg' | 'shotgun' | 'sniper';
  name: string;
  price: number;
  damage: number;
  headMult: number;
  /** Bullets per trigger pull. */
  pellets: number;
  interval: number;
  auto: boolean;
  mag: number;
  reload: number;
  equip: number;
  moveScale: number;
  range: number;
  /** Damage is full up to `near` metres, then fades to `least` of itself at `far`. */
  falloff: { near: number; far: number; least: number } | null;
  /** Magnification while aiming, or 0 for no scope. */
  zoom: number;
  /** Cone half-angles in degrees. `scoped` replaces `base` when fully aimed. */
  spread: { base: number; scoped: number; perShot: number; maxShots: number; move: number; air: number; crouchScale: number };
  /** Climb in degrees, how many shots it takes, then sideways sway starting at a given shot. */
  kick: { up: number; shots: number; sway: number; swayFrom: number };
}

/** Index 1 is the free pistol; everyone always has it. */
export const WEAPONS: readonly WeaponDef[] = [
  {
    id: 'rifle', name: 'Meridian', price: 2900, damage: 40, headMult: 4, pellets: 1, interval: 0.1, auto: true,
    mag: 30, reload: 2.5, equip: 0.7, moveScale: 1, range: 120, falloff: null, zoom: 0,
    spread: { base: 0.12, scoped: 0.12, perShot: 0.05, maxShots: 10, move: 4.2, air: 8, crouchScale: 0.75 },
    kick: { up: 5.2, shots: 5, sway: 1.9, swayFrom: 6 },
  },
  {
    id: 'pistol', name: 'Ember', price: 0, damage: 26, headMult: 4, pellets: 1, interval: 0.15, auto: false,
    mag: 12, reload: 1.6, equip: 0.45, moveScale: 1.06, range: 120, falloff: null, zoom: 0,
    spread: { base: 0.3, scoped: 0.3, perShot: 0.22, maxShots: 5, move: 2.2, air: 6, crouchScale: 0.8 },
    kick: { up: 3.6, shots: 2.5, sway: 0, swayFrom: 0 },
  },
  {
    id: 'smg', name: 'Flicker', price: 950, damage: 22, headMult: 3, pellets: 1, interval: 0.072, auto: true,
    mag: 30, reload: 2.1, equip: 0.55, moveScale: 1.04, range: 90, falloff: { near: 14, far: 30, least: 0.65 }, zoom: 0,
    spread: { base: 0.4, scoped: 0.4, perShot: 0.07, maxShots: 12, move: 1.7, air: 5, crouchScale: 0.8 },
    kick: { up: 3.8, shots: 7, sway: 1.5, swayFrom: 7 },
  },
  {
    id: 'shotgun', name: 'Scorch', price: 900, damage: 17, headMult: 2.5, pellets: 8, interval: 0.85, auto: false,
    mag: 6, reload: 2.6, equip: 0.65, moveScale: 1.02, range: 50, falloff: { near: 6, far: 15, least: 0.3 }, zoom: 0,
    spread: { base: 2.7, scoped: 2.7, perShot: 0.3, maxShots: 2, move: 0.8, air: 1.5, crouchScale: 0.92 },
    kick: { up: 1.5, shots: 2, sway: 0, swayFrom: 0 },
  },
  {
    id: 'sniper', name: 'Zenith', price: 4700, damage: 150, headMult: 2, pellets: 1, interval: 1.45, auto: false,
    mag: 5, reload: 3.4, equip: 1, moveScale: 0.9, range: 200, falloff: null, zoom: 3.4,
    spread: { base: 5, scoped: 0.02, perShot: 0, maxShots: 1, move: 7, air: 12, crouchScale: 0.9 },
    kick: { up: 0, shots: 1, sway: 0, swayFrom: 0 },
  },
];
export const PISTOL = 1;
export const SCOPE_TIME = 0.2;

export type Item = { kind: 'skill'; name: string; price: number } | { kind: 'gun'; name: string; price: number; weapon: number } | { kind: 'shield'; name: string; price: number; amount: number };
const forSale = (weapon: number): Item => ({ kind: 'gun', name: WEAPONS[weapon].name, price: WEAPONS[weapon].price, weapon });
/** A Command buys by index into this list. */
export const SHOP: readonly Item[] = [
  forSale(2), forSale(3), forSale(0), forSale(4),
  { kind: 'shield', name: 'Light shield', price: 400, amount: 25 },
  { kind: 'shield', name: 'Heavy shield', price: 1000, amount: 50 },
  // Name and price depend on the agent; see priceOf in shop.ts.
  { kind: 'skill', name: 'Skill', price: 0 },
];

export const MONEY = {
  start: 800,
  max: 9000,
  win: 3000,
  /** A loss pays more each time it repeats, so a losing team can buy again. */
  loss: [1900, 2400, 2900],
  kill: 200,
  /** Paid to every attacker when the flare is planted. */
  plant: 300,
  /** Everyone gets this in the deciding 13th round. */
  decider: 5000,
} as const;

/**
 * Where a bullet lands relative to the crosshair after `heat` shots, in degrees.
 * Always the same curve: straight up first, then a slow sway. That is what makes it learnable.
 */
export function recoil(def: WeaponDef, heat: number): { up: number; right: number } {
  const k = def.kick, past = Math.max(0, heat - k.swayFrom);
  return { up: k.up * (1 - Math.exp(-heat / k.shots)), right: k.sway * Math.sin(past * 0.42) * Math.min(1, past / 5) };
}

export function damageAt(def: WeaponDef, distance: number): number {
  const f = def.falloff;
  if (!f) return def.damage;
  const k = Math.min(1, Math.max(0, (distance - f.near) / (f.far - f.near)));
  return def.damage * (1 + (f.least - 1) * k);
}
