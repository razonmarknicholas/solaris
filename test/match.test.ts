import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step, IDLE } from '../src/sim/world.ts';
import type { Command, GameEvent, World } from '../src/sim/world.ts';
import { createMatch, useAction } from '../src/sim/match.ts';
import { distances } from '../src/sim/bots.ts';
import { APHELION, cellAt, raycastMap } from '../src/sim/map.ts';
import { MATCH, TICK } from '../src/sim/rules.ts';

const fresh = () => createMatch(APHELION, { seed: 5, skill: 1 });
function run(w: World, seconds: number, cmd: Partial<Command> = {}): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < Math.round(seconds / TICK); i++) out.push(...step(w, new Map([[0, { ...IDLE, ...cmd }]])));
  return out;
}
const types = (ev: GameEvent[]) => ev.map((e) => e.type);
/** Leave only the listed players standing and unable to act on their own. */
function only(w: World, ids: number[]): void {
  for (const p of w.players) { p.alive = ids.includes(p.id); if (p.id) p.kind = 'human'; }
}
function toSite(w: World, letter: string, id = 0): void {
  const c = APHELION.cells.lastIndexOf(letter);
  Object.assign(w.players[id], { x: ((c % APHELION.width) + 0.5) * 2, z: (Math.floor(c / APHELION.width) + 0.5) * 2, y: 0 });
}

test('both sites are reachable from both spawns, and defenders arrive first', () => {
  for (const s of ['A', 'B']) {
    const d = distances(APHELION, APHELION.cells.indexOf(s));
    const from = (spots: readonly { x: number; z: number }[]) => d[cellAt(APHELION, spots[0].x, spots[0].z)];
    assert.ok(from(APHELION.defendSpawns) > 0 && from(APHELION.attackSpawns) > from(APHELION.defendSpawns));
  }
});

test('the two start zones cannot see each other', () => {
  const zone = (re: RegExp) => [...APHELION.cells].flatMap((c, i) => (re.test(c) ? [0.2, 1, 1.8].flatMap((o) => [0.2, 1.8].map((q) => [(i % APHELION.width) * 2 + o, Math.floor(i / APHELION.width) * 2 + q])) : []));
  for (const [ax, az] of zone(/t/i)) for (const [bx, bz] of zone(/c/i)) {
    const d = Math.hypot(bx - ax, bz - az);
    assert.ok(raycastMap(APHELION, ax, 1.5, az, (bx - ax) / d, 0, (bz - az) / d, d), `${ax},${az} sees ${bx},${bz}`);
  }
});

test('doorways stop bullets above head height and never sit next to a crate', () => {
  const at = APHELION.cells.indexOf('nn'), cx = at % APHELION.width, cz = Math.floor(at / APHELION.width);
  const x = (cx + 1) * 2, z = (cz + 2) * 2;
  assert.ok((raycastMap(APHELION, x, 1.5, z, 0, 0, -1, 50)?.t ?? 99) > 4);
  assert.equal(raycastMap(APHELION, x, 4, z, 0, 0, -1, 50)?.t, 2);
  assert.equal(raycastMap(APHELION, x, 1.5, z - 3, 0, 1, 0, 50)?.t.toFixed(2), '1.70');
  [...APHELION.cells].forEach((c, i) => {
    if (c === 'n') for (const n of [i - 1, i + 1, i - APHELION.width, i + APHELION.width]) assert.doesNotMatch(APHELION.cells[n], /[12h]/);
  });
});

test('bots can walk every open cell, balcony included', () => {
  const d = distances(APHELION, APHELION.cells.indexOf('A'));
  [...APHELION.cells].forEach((c, i) => { if (/[.ABtTcCnuvp]/.test(c)) assert.ok(d[i] >= 0, `cell ${i % APHELION.width},${Math.floor(i / APHELION.width)}`); });
});

test('nobody leaves the start zone or fires during prep', () => {
  const w = fresh();
  const ev = run(w, MATCH.prep - 0.1, { moveY: 1, moveX: 0.3, fire: true, jump: true });
  assert.ok(!types(ev).includes('shot'));
  for (const p of w.players) assert.match(APHELION.cells[cellAt(APHELION, p.x, p.z)], p.team === 0 ? /t/i : /c/i);
});

test('plant, then the fuse wins it for the attackers', () => {
  const w = fresh();
  only(w, [0, 5]);
  run(w, MATCH.prep + 0.1);
  assert.equal(useAction(w, w.players[0]), null);
  toSite(w, 'A');
  assert.ok(!types(run(w, MATCH.plant - 0.2, { use: true })).includes('planted'));
  run(w, 0.1); // letting go loses the progress
  assert.ok(!types(run(w, 1, { use: true })).includes('planted'));
  assert.ok(types(run(w, MATCH.plant, { use: true, moveX: 1 })).includes('planted'));
  toSite(w, 'B');
  assert.ok(types(run(w, MATCH.fuse + 0.1)).includes('exploded'));
  assert.deepEqual([w.match!.score, w.match!.reason], [[1, 0], 'exploded']);
});

test('defuse wins it for the defenders even when no attacker is left', () => {
  const w = fresh();
  w.match!.attackers = 1;
  only(w, [0]);
  Object.assign(w.match!, { phase: 'planted', timeLeft: 20 });
  toSite(w, 'B');
  Object.assign(w.match!.flare, { state: 'planted', carrier: -1, x: w.players[0].x, z: w.players[0].z });
  run(w, 2);
  assert.equal(w.match!.phase, 'planted');
  run(w, MATCH.defuse + 0.1, { use: true });
  assert.deepEqual([w.match!.score, w.match!.reason], [[1, 0], 'defused']);
});

test('time running out favours the defenders', () => {
  const w = fresh();
  only(w, [0, 5]);
  run(w, MATCH.prep + MATCH.round + 0.2);
  assert.deepEqual([w.match!.score, w.match!.reason], [[0, 1], 'time']);
});

test('a dead carrier drops the flare and a teammate picks it up', () => {
  const w = fresh();
  only(w, [0, 1, 5]);
  run(w, MATCH.prep + 0.1);
  const [me, mate, foe] = [w.players[0], w.players[1], w.players[5]];
  foe.x = me.x; foe.z = me.z - 2; foe.yaw = Math.PI; me.hp = 1;
  const ev = step(w, new Map([[5, { ...IDLE, yaw: Math.PI, fire: true }]]));
  assert.ok(types(ev).includes('drop'));
  mate.x = me.x; mate.z = me.z;
  assert.ok(types(run(w, 0.1)).includes('pickup'));
  assert.equal(w.match!.flare.carrier, 1);
});

// Whole matches played by ten bots, checked for the things that must always hold.
for (const seed of [1, 2, 3]) {
  test(`bot match ${seed} plays to a finish`, () => {
    const w = createMatch(APHELION, { seed, skill: 1, humans: 0 });
    const seen = new Set<string>();
    const sides: number[] = [];
    for (let i = 0; i < 64 * 60 * 45 && w.match!.phase !== 'over'; i++) {
      for (const e of step(w, new Map())) {
        seen.add(e.type);
        if (e.type === 'round-end') sides[w.match!.round] = w.match!.attackers;
      }
    }
    const [a, b] = w.match!.score;
    assert.equal(w.match!.phase, 'over');
    assert.equal(Math.max(a, b), MATCH.roundsToWin);
    assert.ok(a + b <= 13);
    assert.deepEqual([sides[1], sides[6], sides[7]], [0, 0, 1]);
    assert.ok(seen.has('planted') && seen.has('hit'));
  });
}

test('a match replays identically from a copy', () => {
  const a = createMatch(APHELION, { seed: 9, skill: 2 });
  run(a, 25, { moveY: 1 });
  const b: World = JSON.parse(JSON.stringify(a));
  run(a, 25, { moveX: 1, fire: true }); run(b, 25, { moveX: 1, fire: true });
  assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(a)));
});
