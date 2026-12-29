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
  headRadius: 0.21,
  bodyRadius: 0.26,
} as const;

export const TARGET_HP = 150;
export const TARGET_RESPAWN = 1.6;

export const MATCH = {
  teamSize: 5,
  /** First to this many rounds wins. At 6-6 the 13th round decides. */
  roundsToWin: 7,
  /** Sides swap after this many rounds. */
  half: 6,
  prep: 8,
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
  id: 'rifle' | 'pistol';
  name: string;
  damage: number;
  headMult: number;
  interval: number;
  auto: boolean;
  mag: number;
  reload: number;
  equip: number;
  moveScale: number;
  range: number;
  /** Cone half-angles in degrees. */
  spread: { base: number; perShot: number; maxShots: number; move: number; air: number; crouchScale: number };
}

export const WEAPONS: readonly WeaponDef[] = [
  {
    id: 'rifle', name: 'Meridian', damage: 40, headMult: 4, interval: 0.1, auto: true,
    mag: 30, reload: 2.5, equip: 0.7, moveScale: 1, range: 120,
    spread: { base: 0.12, perShot: 0.05, maxShots: 10, move: 4.2, air: 8, crouchScale: 0.75 },
  },
  {
    id: 'pistol', name: 'Ember', damage: 26, headMult: 4, interval: 0.15, auto: false,
    mag: 12, reload: 1.6, equip: 0.45, moveScale: 1.06, range: 120,
    spread: { base: 0.3, perShot: 0.22, maxShots: 5, move: 2.2, air: 6, crouchScale: 0.8 },
  },
];

/**
 * Where a bullet lands relative to the crosshair after `heat` shots, in degrees.
 * Always the same curve: straight up first, then a slow sway. That is what makes it learnable.
 */
export function recoil(def: WeaponDef, heat: number): { up: number; right: number } {
  if (def.id === 'pistol') return { up: Math.min(3.6, heat * 0.9), right: 0 };
  const up = 5.2 * (1 - Math.exp(-heat / 5));
  const sway = Math.max(0, heat - 6);
  return { up, right: 1.9 * Math.sin(sway * 0.42) * Math.min(1, sway / 5) };
}
