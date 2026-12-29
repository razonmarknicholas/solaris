import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step, IDLE, createWorld } from '../src/sim/world.ts';
import type { Command, GameEvent, World } from '../src/sim/world.ts';
import { createMatch } from '../src/sim/match.ts';
import { APHELION, RANGE, parseMap } from '../src/sim/map.ts';
import { MATCH, MONEY, SHOP, TICK, WEAPONS } from '../src/sim/rules.ts';

const item = (name: string) => SHOP.findIndex((i) => i.name === name);
const [SMG, SHOTGUN, RIFLE, SNIPER, LIGHT, HEAVY] = ['Flicker', 'Scorch', 'Meridian', 'Zenith', 'Light shield', 'Heavy shield'].map(item);
const fresh = (credits = 9000) => { const w = createMatch(APHELION, { seed: 5, skill: 1 }); w.players[0].credits = credits; return w; };
const act = (w: World, cmd: Partial<Command>): GameEvent[] => step(w, new Map([[0, { ...IDLE, ...cmd }]]));
function run(w: World, seconds: number, cmd: Partial<Command> = {}): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < Math.round(seconds / TICK); i++) out.push(...act(w, cmd));
  return out;
}

test('everyone starts with a pistol and the starting credits', () => {
  const w = createMatch(APHELION, { seed: 5, skill: 1 });
  assert.deepEqual([w.players[0].guns, w.players[0].credits, w.players[0].hp], [[-1, 1], MONEY.start, 100]);
});

test('buying costs the price, and buying it again sells it back', () => {
  const w = fresh(4000), p = w.players[0];
  act(w, { buy: RIFLE });
  assert.deepEqual([p.credits, p.guns[0], p.slot], [1100, 0, 0]);
  act(w, { buy: HEAVY });
  assert.deepEqual([p.credits, p.shield], [100, 50]);
  act(w, { buy: RIFLE }); act(w, { buy: HEAVY });
  assert.deepEqual([p.credits, p.guns[0], p.shield, p.slot], [4000, -1, 0, 1]);
});

test('switching purchases refunds the first one', () => {
  const w = fresh(3000), p = w.players[0];
  act(w, { buy: RIFLE }); act(w, { buy: SMG });
  assert.deepEqual([p.credits, p.guns[0]], [3000 - 950, 2]);
  act(w, { buy: HEAVY }); act(w, { buy: LIGHT });
  assert.deepEqual([p.credits, p.shield], [3000 - 950 - 400, 25]);
});

test('no order of buying, selling and dropping creates credits', () => {
  const w = fresh(9000), p = w.players[0];
  let seed = 3, dropped = 0;
  const rnd = (n: number) => Math.floor(((seed = (seed * 48271) % 2147483647) / 2147483647) * n);
  for (let i = 0; i < 600; i++) {
    w.match!.timeLeft = 5;
    const had = p.guns[0], drop = rnd(8) === 0;
    act(w, drop ? { drop: true } : { buy: rnd(SHOP.length) });
    if (drop && had >= 0) dropped += WEAPONS[had].price;
    w.match!.drops.length = 0;
    const worth = p.credits + (p.guns[0] >= 0 ? WEAPONS[p.guns[0]].price : 0) + (p.shield === 50 ? 1000 : p.shield === 25 ? 400 : 0) + p.charges[1] * 250;
    assert.ok(p.credits >= 0 && worth + dropped <= 9000, `worth ${worth} after dropping ${dropped}`);
  }
});

test('the shop refuses what you cannot afford and closes with prep', () => {
  const w = fresh(800), p = w.players[0];
  assert.ok(act(w, { buy: RIFLE }).some((e) => e.type === 'refused'));
  run(w, MATCH.prep);
  act(w, { buy: LIGHT });
  assert.deepEqual([p.credits, p.shield], [800, 0]);
  act(w, { buy: 99 }); act(w, { buy: -7 }); act(w, { buy: NaN });
});

test('credits for winning, losing in a row, and the cap', () => {
  const w = fresh(0), p = w.players[0];
  const lose = () => { w.match!.phase = 'live'; for (const o of w.players) o.alive = o.team === 1; act(w, {}); };
  const got: number[] = [];
  for (let i = 0; i < 4; i++) { p.credits = 0; lose(); got.push(p.credits); run(w, MATCH.after + 0.1); }
  assert.deepEqual(got, [1900, 2400, 2900, 2900]);
  p.credits = 8000;
  w.match!.phase = 'live';
  for (const o of w.players) o.alive = o.team === 0;
  act(w, {});
  assert.equal(p.credits, MONEY.max);
});

test('survivors keep their gear, the dead lose it, and halftime resets everyone', () => {
  const w = fresh(9000), [p, mate] = w.players;
  act(w, { buy: RIFLE });
  mate.guns[0] = 0;
  w.match!.phase = 'live';
  for (const o of w.players) o.alive = o.team === 0;
  mate.hp = 1;
  act(w, {});
  // A teammate falls after the round is decided.
  const foe = w.players[5];
  Object.assign(foe, { alive: true, kind: 'human', x: mate.x, z: mate.z - 3 });
  Object.assign(mate, { kind: 'human' });
  step(w, new Map([[5, { ...IDLE, yaw: Math.PI, fire: true }]]));
  assert.deepEqual([mate.alive, mate.guns[0], w.match!.drops.length], [false, -1, 1]);
  run(w, MATCH.after + 0.1);
  assert.equal(p.guns[0], 0);
  w.match!.round = MATCH.half; w.match!.phase = 'ended'; w.match!.winner = 0; w.match!.timeLeft = 0;
  act(w, {});
  assert.deepEqual([w.match!.round, p.guns[0], p.credits], [7, -1, MONEY.start]);
});

test('a dropped gun is picked up by walking over it, or swapped with use', () => {
  const w = fresh(9000), p = w.players[0];
  act(w, { buy: RIFLE });
  p.ammo[0] = 11;
  act(w, { drop: true });
  assert.deepEqual([p.guns[0], w.match!.drops.length], [-1, 1]);
  const d = w.match!.drops[0];
  run(w, 1);
  p.x = d.x; p.z = d.z;
  act(w, {});
  assert.deepEqual([p.guns[0], p.ammo[0]], [0, 11]);
  w.match!.drops.push({ weapon: 4, ammo: 3, x: p.x, z: p.z, wait: 0 });
  run(w, 0.2);
  assert.equal(p.guns[0], 0);
  act(w, { use: true });
  assert.deepEqual([p.guns[0], w.match!.drops[0].weapon], [4, 0]);
});

const DUEL = (gap: number) => createWorld(parseMap('duel', ['###', '#D#', ...Array(gap).fill('#.#'), '#S#', '###']));
function firstHit(gap: number, buy: number, cmd: Partial<Command> = {}): { damage: number; shots: number } {
  const w = DUEL(gap);
  act(w, { buy });
  run(w, 1.2, cmd);
  const ev = act(w, { ...cmd, fire: true, pitch: Math.atan2(-0.55, (gap + 1) * 2) });
  return { damage: ev.reduce((a, e) => a + (e.type === 'hit' ? e.damage : 0), 0), shots: ev.filter((e) => e.type === 'shot').length };
}
test('the shotgun fires eight pellets and is weak at range', () => {
  const near = firstHit(1, SHOTGUN), far = firstHit(9, SHOTGUN);
  assert.equal(near.shots, 8);
  assert.ok(near.damage > 90, `near ${near.damage}`);
  assert.ok(far.damage < 40, `far ${far.damage}`);
});

test('the sniper is exact only through the scope', () => {
  assert.equal(firstHit(14, SNIPER, { aim: true }).damage, 150);
  const w = createWorld(RANGE);
  act(w, { buy: SNIPER });
  run(w, 1.2, { aim: true });
  assert.equal(w.players[0].scope, 1);
  run(w, 0.3);
  assert.equal(w.players[0].scope, 0);
});

test('a shield takes damage before health', () => {
  const w = DUEL(3), t = w.players[1];
  t.shield = 25;
  run(w, 0.2);
  act(w, { fire: true, pitch: Math.atan2(-0.55, 8) });
  assert.deepEqual([t.shield, t.hp], [0, 150 - 15]);
});
