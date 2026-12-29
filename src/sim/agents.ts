// The four agents and the numbers behind their skills.

export type SkillKind =
  | 'dash' | 'flash' | 'overdrive' | 'smoke' | 'fire' | 'eclipse' | 'mend' | 'barrier' | 'revive' | 'radar' | 'shock' | 'sunfall';

export interface Skill {
  kind: SkillKind;
  name: string;
  about: string;
  /** How it is aimed: at once, thrown in an arc, at a spot in view, or as a wall in front. */
  aim: 'now' | 'throw' | 'spot' | 'wall';
}
export interface Agent {
  id: string;
  name: string;
  role: string;
  /** Q is free every round, E is bought, X needs ultimate points. */
  skills: readonly [Skill, Skill, Skill];
  /** Price of one E charge. */
  price: number;
}

export const AGENTS: readonly Agent[] = [
  {
    id: 'comet', name: 'Comet', role: 'Duelist', price: 250, skills: [
      { kind: 'dash', name: 'Dash', about: 'Burst in the direction you are moving', aim: 'now' },
      { kind: 'flash', name: 'Flash', about: 'Blinds enemies who are looking at it. Look away yourself', aim: 'throw' },
      { kind: 'overdrive', name: 'Overdrive', about: 'Faster legs and reloads. Kills heal you and refill Dash', aim: 'now' },
    ],
  },
  {
    id: 'umbra', name: 'Umbra', role: 'Controller', price: 250, skills: [
      { kind: 'smoke', name: 'Smoke', about: 'A cloud nobody can see through', aim: 'spot' },
      { kind: 'fire', name: 'Cinder', about: 'Burns the ground where it lands, and you if you stand in it', aim: 'throw' },
      { kind: 'eclipse', name: 'Eclipse', about: 'Enemies can only see a few metres', aim: 'now' },
    ],
  },
  {
    id: 'beacon', name: 'Beacon', role: 'Sentinel', price: 300, skills: [
      { kind: 'mend', name: 'Mend', about: 'Heals the teammate you look at, or yourself', aim: 'now' },
      { kind: 'barrier', name: 'Barrier', about: 'A wall that stops bullets until it breaks', aim: 'wall' },
      { kind: 'revive', name: 'Second Dawn', about: 'Brings back a fallen teammate next to you', aim: 'now' },
    ],
  },
  {
    id: 'lance', name: 'Lance', role: 'Initiator', price: 250, skills: [
      { kind: 'radar', name: 'Radar', about: 'Shows enemies near it through walls', aim: 'throw' },
      { kind: 'shock', name: 'Shock', about: 'Slows enemies and ruins their aim', aim: 'throw' },
      { kind: 'sunfall', name: 'Sunfall', about: 'Calls down a burning beam', aim: 'spot' },
    ],
  },
];

export const ULT_COST = 6;

export const SKILL = {
  dash: { speed: 17, time: 0.2 },
  flash: { fuse: 0.75, range: 40, blind: 2, glance: 0.5 },
  overdrive: { time: 9, speed: 1.22, heal: 50 },
  smoke: { arm: 0.6, time: 14, radius: 3.1 },
  fire: { time: 7, radius: 2.7, dps: 42 },
  eclipse: { time: 6, sight: 9 },
  mend: { amount: 60, time: 3, reach: 14 },
  barrier: { time: 16, half: 3, height: 2.7, ahead: 2.4, hp: 480 },
  revive: { reach: 3 },
  radar: { time: 2.6, radius: 13, mark: 1.2 },
  shock: { radius: 4.6, time: 2.6, slow: 0.5, spread: 3 },
  sunfall: { arm: 1.5, time: 2.6, radius: 3.6, dps: 85 },
  reach: 40,
  throwSpeed: 15,
  throwLift: 2,
  gravity: 12,
} as const;
