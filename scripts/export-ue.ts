// Writes the gameplay numbers as CSV files that Unreal imports as DataTables (ue5/data).
// Unreal measures in centimetres, so every distance and speed here is multiplied by 100. Times stay in seconds.
import { mkdirSync, writeFileSync } from 'node:fs';
import { AGENTS, SKILL, ULT_COST } from '../src/sim/agents.ts';
import { BODY, MATCH, MONEY, MOVE, PLAYER_HP, SHOP, WEAPONS } from '../src/sim/rules.ts';

const OUT = 'ue5/data';
const CM = 100;
const cm = (v: number): number => Math.round(v * CM * 100) / 100;
const cell = (v: unknown): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const write = (file: string, head: string[], rows: unknown[][]): void => {
  writeFileSync(`${OUT}/${file}`, [['---', ...head], ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n');
};
mkdirSync(OUT, { recursive: true });

write('Weapons.csv',
  ['Name', 'Price', 'Damage', 'HeadMult', 'Pellets', 'Interval', 'Auto', 'Mag', 'Reload', 'Equip', 'MoveScale', 'RangeCm',
    'FalloffNearCm', 'FalloffFarCm', 'FalloffLeast', 'Zoom', 'SpreadBase', 'SpreadScoped', 'SpreadPerShot', 'SpreadMaxShots',
    'SpreadMove', 'SpreadAir', 'CrouchScale', 'KickUp', 'KickShots', 'KickSway', 'KickSwayFrom'],
  WEAPONS.map((w) => [w.id, w.name, w.price, w.damage, w.headMult, w.pellets, w.interval, w.auto, w.mag, w.reload, w.equip, w.moveScale,
    cm(w.range), cm(w.falloff?.near ?? w.range), cm(w.falloff?.far ?? w.range), w.falloff?.least ?? 1, w.zoom,
    w.spread.base, w.spread.scoped, w.spread.perShot, w.spread.maxShots, w.spread.move, w.spread.air, w.spread.crouchScale,
    w.kick.up, w.kick.shots, w.kick.sway, w.kick.swayFrom]));

write('Agents.csv', ['Name', 'Role', 'SkillPrice', 'Q', 'E', 'X', 'UltCost'],
  AGENTS.map((a) => [a.id, a.name, a.role, a.price, ...a.skills.map((s) => s.kind), ULT_COST]));

// Distances in a skill's numbers: anything named like a length becomes centimetres.
const LENGTH = /^(radius|range|reach|half|height|ahead|sight)$/;
// Dash speed is metres per second; Overdrive speed is a multiplier.
const isLength = (kind: string, key: string): boolean => LENGTH.test(key) || (kind === 'dash' && key === 'speed');
write('Skills.csv', ['Name', 'About', 'Aim', 'Params'],
  AGENTS.flatMap((a) => a.skills).map((s) => {
    const p = SKILL[s.kind] as Record<string, number>;
    const params = Object.entries(p).map(([k, v]) => `${k}=${isLength(s.kind, k) ? cm(v) : v}`).join(';');
    return [s.kind, s.name, s.about, s.aim, params];
  }));

write('Shop.csv', ['Kind', 'Name', 'Price', 'Amount'],
  SHOP.map((it, i) => [`item${i}`, it.kind, it.name, it.price, it.kind === 'shield' ? it.amount : 0]));

const rules: [string, number][] = [
  ['RunSpeedCm', cm(MOVE.runSpeed)], ['WalkScale', MOVE.walkScale], ['CrouchScale', MOVE.crouchScale], ['GravityCm', cm(MOVE.gravity)],
  ['JumpSpeedCm', cm(MOVE.jumpSpeed)], ['StepUpCm', cm(MOVE.stepUp)], ['BodyRadiusCm', cm(BODY.radius)], ['EyeStandCm', cm(BODY.eyeStand)],
  ['EyeCrouchCm', cm(BODY.eyeCrouch)], ['HeadRadiusCm', cm(BODY.headRadius)], ['HitBodyRadiusCm', cm(BODY.bodyRadius)], ['PlayerHp', PLAYER_HP],
  ['TeamSize', MATCH.teamSize], ['RoundsToWin', MATCH.roundsToWin], ['Half', MATCH.half], ['Prep', MATCH.prep], ['Round', MATCH.round],
  ['Plant', MATCH.plant], ['Defuse', MATCH.defuse], ['Fuse', MATCH.fuse], ['After', MATCH.after], ['BlastRadiusCm', cm(MATCH.blastRadius)],
  ['MoneyStart', MONEY.start], ['MoneyMax', MONEY.max], ['MoneyWin', MONEY.win], ['MoneyLoss1', MONEY.loss[0]], ['MoneyLoss2', MONEY.loss[1]],
  ['MoneyLoss3', MONEY.loss[2]], ['MoneyKill', MONEY.kill], ['MoneyPlant', MONEY.plant], ['MoneyDecider', MONEY.decider],
];
write('Rules.csv', ['Value'], rules.map(([k, v]) => [k, v]));
console.log('wrote', OUT);
