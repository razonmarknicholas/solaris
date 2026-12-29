import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step, IDLE } from '../src/sim/world.ts';
import type { Command, GameEvent, World } from '../src/sim/world.ts';
import { createMatch } from '../src/sim/match.ts';
import { AGENTS, SKILL, ULT_COST } from '../src/sim/agents.ts';
import { APHELION, WALL_HEIGHT, cellAt } from '../src/sim/map.ts';
import { canSee } from '../src/sim/sight.ts';
import { TICK } from '../src/sim/rules.ts';

function run(w: World, seconds: number, cmd: Partial<Command> = {}): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < Math.round(seconds / TICK); i++) out.push(...step(w, new Map([[0, { ...IDLE, yaw: w.players[0].yaw, pitch: w.players[0].pitch, ...cmd }]])));
  return out;
}
/** Me as an agent facing one enemy down an open line, with one teammate behind me. Nobody acts on their own. */
function duel(agent: number, gap: number): World {
  const w = createMatch(APHELION, { seed: 3, skill: 1, agent });
  w.match!.phase = 'live'; w.match!.timeLeft = 999;
  for (const p of w.players) { p.kind = 'human'; p.alive = p.id === 0 || p.id === 1 || p.id === 5; p.charges = [1, 1]; p.ult = ULT_COST; }
  const free = (x: number, z: number) => APHELION.heights[cellAt(APHELION, x, z)] === 0;
  for (let c = 0; c < APHELION.cells.length; c++) {
    const x = (c % APHELION.width) * 2 + 1, z = Math.floor(c / APHELION.width) * 2 + 1;
    const ok = [-2, 0, 2].every((o) => Array.from({ length: gap / 2 + 3 }, (_, i) => i - 1).every((i) => x + o > 0 && z + 2 < APHELION.depth * 2 && z - i * 2 > 0 && free(x + o, z - i * 2)));
    if (!ok) continue;
    Object.assign(w.players[0], { x, z, y: 0, yaw: 0, pitch: 0 });
    Object.assign(w.players[1], { x, z: z + 1.5, y: 0, yaw: 0 });
    Object.assign(w.players[5], { x, z: z - gap, y: 0, yaw: Math.PI });
    return w;
  }
  throw new Error('no open line on the map');
}

test('every agent has one free, one bought and one ultimate skill, all different', () => {
  const kinds = AGENTS.flatMap((a) => a.skills.map((s) => s.kind));
  assert.equal(new Set(kinds).size, 12);
  const w = createMatch(APHELION, { seed: 1, skill: 0, agent: 2 });
  assert.equal(w.players[0].agent, 2);
  assert.deepEqual([...new Set(w.players.slice(0, 5).map((p) => p.agent))].sort(), [0, 1, 2, 3]);
  assert.deepEqual([w.players[0].charges, w.players[0].ult], [[1, 0], 0]);
});

test('skills are locked before the round starts and cost their charge after', () => {
  const w = duel(0, 8);
  w.match!.phase = 'prep';
  run(w, TICK, { cast: 1 });
  assert.equal(w.players[0].charges[0], 1);
  w.match!.phase = 'live';
  const z = w.players[0].z;
  run(w, TICK, { cast: 1 }); run(w, 0.3);
  assert.equal(w.players[0].charges[0], 0);
  assert.ok(z - w.players[0].z > 2.5, 'dash covers ground');
  run(w, TICK, { cast: 3 });
  assert.equal(w.players[0].ult, 0);
});

test('smoke hides both sides, but not from someone right next to you', () => {
  const w = duel(1, 8), [me, , , , , foe] = w.players;
  assert.ok(canSee(w, me, foe));
  me.pitch = -0.38;
  run(w, TICK, { cast: 1 }); run(w, 1);
  assert.ok(!canSee(w, me, foe) && !canSee(w, foe, me));
  foe.z = me.z - 1.2;
  assert.ok(canSee(w, me, foe));
  run(w, SKILL.smoke.time);
  assert.equal(w.fields.length, 0);
});

test('a flash blinds an enemy who looks at it and spares one who turned away', () => {
  for (const away of [false, true]) {
    const w = duel(0, 16), foe = w.players[5]; // it bursts about 11 m out
    foe.yaw = away ? 0 : Math.PI;
    const cmds = (c: Partial<Command>) => step(w, new Map([[0, { ...IDLE, pitch: 0.5, ...c }], [5, { ...IDLE, yaw: foe.yaw }]]));
    w.players[0].charges = [0, 1];
    cmds({ cast: 2, pitch: 0.1 });
    let most = 0;
    for (let i = 0; i < 80; i++) { cmds({}); most = Math.max(most, foe.blind); }
    assert.ok(away ? most <= SKILL.flash.glance : most > 1.5, `away ${away}: ${most}`);
    assert.equal(w.players[1].blind, 0);
  }
});

test('a barrier stops bullets until it breaks', () => {
  const w = duel(2, 10), foe = w.players[5];
  run(w, TICK, { cast: 2 }); run(w, 0.6);
  assert.ok(w.fields[0].bx - w.fields[0].ax > 2);
  w.players[0].ammo = [0, 99];
  for (let i = 0; i < 6; i++) { run(w, TICK, { fire: true }); run(w, 0.4); }
  assert.equal(foe.hp, 100);
  assert.ok(w.fields[0].hp < SKILL.barrier.hp);
  w.fields[0].hp = 1;
  const ev = [...run(w, TICK, { fire: true }), ...run(w, 0.1)];
  assert.ok(ev.some((e) => e.type === 'broken'));
  assert.equal(w.fields.length, 0);
});

test('mend heals a hurt teammate in view, and does nothing when nobody is hurt', () => {
  const w = duel(2, 8), mate = w.players[1];
  assert.ok(run(w, TICK, { cast: 1 }).some((e) => e.type === 'refused'));
  assert.equal(w.players[0].charges[0], 1);
  mate.hp = 30;
  run(w, TICK, { cast: 1, yaw: Math.PI, pitch: -0.2 }); run(w, SKILL.mend.time + 0.2);
  assert.ok(Math.abs(mate.hp - 90) < 0.5, String(mate.hp));
});

test('second dawn brings a teammate back with a pistol', () => {
  const w = duel(2, 8), mate = w.players[1];
  mate.alive = false; mate.hp = 0;
  run(w, TICK, { cast: 3 });
  assert.ok(mate.alive && mate.hp === 100 && mate.guns[1] >= 0);
});

test('fire, shock, radar and sunfall affect enemies only', () => {
  const at = (agent: number, slot: number, seconds: number, pitch: number) => {
    const w = duel(agent, 8);
    w.players[1].x = w.players[5].x; w.players[1].z = w.players[5].z + 1;
    run(w, TICK, { cast: slot, pitch }); run(w, seconds);
    return w;
  };
  // Aim the lobs by trying a few angles, as a player would.
  const works = (agent: number, slot: number, seconds: number, ok: (w: World) => boolean) => {
    const w = [-0.6, -0.4, -0.25, -0.15, -0.05, 0.05].map((p) => at(agent, slot, seconds, p));
    assert.ok(w.some(ok), `${AGENTS[agent].skills[slot - 1].name} had no effect`);
    for (const x of w) assert.ok(x.players[1].hp === 100 && x.players[1].stun === 0);
  };
  works(1, 2, 2.5, (w) => w.players[5].hp < 100);
  works(3, 2, 1.2, (w) => w.players[5].stun > 0);
  works(3, 1, 1.2, (w) => w.players[5].revealed > 0);
  works(3, 3, 3, (w) => w.players[5].hp < 100);
});

test('eclipse shortens enemy sight only, and overdrive rewards a kill', () => {
  const w = duel(1, 14), [me, , , , , foe] = w.players;
  run(w, TICK, { cast: 3 });
  assert.ok(canSee(w, me, foe) && !canSee(w, foe, me));
  const o = duel(0, 8);
  run(o, TICK, { cast: 3 });
  Object.assign(o.players[0], { hp: 40, charges: [0, 0], equipping: 0 });
  o.players[5].hp = 1;
  run(o, TICK, { fire: true });
  assert.ok(!o.players[5].alive);
  assert.deepEqual([o.players[0].hp, o.players[0].charges[0]], [90, 1]);
});

test('bots use every skill in real matches, and nobody ends up inside a wall', () => {
  const used = new Set<string>();
  for (let seed = 1; seed <= 6; seed++) {
    const w = createMatch(APHELION, { seed, skill: 2, humans: 0 });
    for (let i = 0; i < 64 * 420 && w.match!.phase !== 'over'; i++) {
      for (const e of step(w, new Map())) if (e.type === 'cast') used.add(e.kind);
      if (i % 16 === 0) for (const p of w.players) assert.ok(!p.alive || APHELION.heights[cellAt(APHELION, p.x, p.z)] < WALL_HEIGHT, `${p.name} is in a wall`);
      assert.ok(w.fields.length < 20);
    }
  }
  assert.deepEqual([...used].sort(), AGENTS.flatMap((a) => a.skills.map((s) => s.kind)).sort());
});

test('a world with skills in play is still plain data that replays the same', () => {
  const a = createMatch(APHELION, { seed: 9, skill: 2, humans: 0 });
  for (let i = 0; i < 64 * 40; i++) step(a, new Map());
  const { map, ...rest } = a, b: World = { ...JSON.parse(JSON.stringify(rest)), map };
  for (let i = 0; i < 64 * 10; i++) { step(a, new Map()); step(b, new Map()); }
  assert.deepEqual(JSON.parse(JSON.stringify({ ...a, map: 0 })), JSON.parse(JSON.stringify({ ...b, map: 0 })));
});
