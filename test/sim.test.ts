import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, spreadOf, eyeHeight, IDLE } from '../src/sim/world.ts';
import type { Command, GameEvent, World } from '../src/sim/world.ts';
import { parseMap, raycastMap, RANGE } from '../src/sim/map.ts';
import { BODY, MOVE, TICK, TICK_RATE, WEAPONS, recoil } from '../src/sim/rules.ts';

const OPEN = parseMap('open', ['##########', '#........#', '#........#', '#...S....#', '#........#', '#........#', '##########']);
const DUEL = parseMap('duel', ['#####', '#...#', '#.D.#', '#...#', '#...#', '#...#', '#.S.#', '#####']);
const me = (w: World) => w.players[0];

function run(w: World, ticks: number, cmd: Partial<Command>): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...step(w, new Map([[0, { ...IDLE, ...cmd }]])));
  return out;
}
const shots = (ev: GameEvent[]) => ev.filter((e) => e.type === 'shot');
const hits = (ev: GameEvent[]) => ev.flatMap((e) => (e.type === 'hit' ? [e] : []));
/** Pitch from the standing eye to a height, at the duel distance. */
const aim = (y: number) => Math.atan2(y - BODY.eyeStand, 8);

test('running reaches run speed, walking and crouching are slower', () => {
  const speed = (cmd: Partial<Command>) => { const w = createWorld(OPEN); run(w, 32, { moveX: 1, ...cmd }); return me(w).vx; };
  assert.ok(Math.abs(speed({}) - MOVE.runSpeed) < 0.01);
  assert.ok(Math.abs(speed({ walk: true }) - MOVE.runSpeed * MOVE.walkScale) < 0.01);
  assert.ok(speed({ crouch: true }) < MOVE.runSpeed * 0.5);
});

test('diagonal movement is not faster', () => {
  const w = createWorld(OPEN);
  run(w, 30, { moveX: 1, moveY: 1 });
  assert.ok(Math.hypot(me(w).vx, me(w).vz) <= MOVE.runSpeed + 0.01);
});

test('counter-strafing becomes accurate much sooner than letting go', () => {
  const ticksToAccurate = (moveX: number) => {
    const w = createWorld(OPEN);
    run(w, 30, { moveX: 1 });
    let n = 0;
    while (spreadOf(me(w)) > WEAPONS[0].spread.base + 0.01) { run(w, 1, { moveX }); n++; }
    return n;
  };
  const counter = ticksToAccurate(-1), release = ticksToAccurate(0);
  assert.ok(counter * TICK < 0.08, `counter ${counter} ticks`);
  assert.ok(release > counter * 2, `release ${release} vs counter ${counter}`);
});

test('a jump clears a crate but not a double crate', () => {
  const climb = (cell: string) => {
    const w = createWorld(parseMap('j', ['######', `#.S.${cell}#`, '######']));
    for (let i = 0; i < 200; i++) run(w, 1, { moveX: 1, jump: i < 150 && i % 50 === 5 });
    return me(w).y;
  };
  assert.equal(climb('1'), 1);
  assert.equal(climb('2'), 0);
});

test('no input sequence gets a player inside a wall', () => {
  const w = createWorld(RANGE);
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 3000; i++) {
    run(w, 8, { moveX: rnd() * 2 - 1, moveY: 1, yaw: rnd() * 7, jump: rnd() < 0.3, crouch: rnd() < 0.2 });
    const p = me(w);
    assert.ok(p.x > 2 && p.z > 2 && p.x < RANGE.width * 2 - 2 && p.z < RANGE.depth * 2 - 2, `escaped at ${p.x},${p.z}`);
    const under = RANGE.heights[Math.floor(p.z / 2) * RANGE.width + Math.floor(p.x / 2)];
    assert.ok(p.y >= under - 1e-6, `inside a block at ${p.x},${p.y},${p.z}`);
  }
});

test('rays hit walls, tops and floor where they should', () => {
  assert.deepEqual(raycastMap(OPEN, 9, 1, 7, 1, 0, 0, 100), { t: 9, nx: -1, ny: 0, nz: 0 });
  const floor = raycastMap(OPEN, 9, 1, 7, 0, -1, 0, 100);
  assert.deepEqual([floor?.t, floor?.ny], [1, 1]);
  assert.equal(raycastMap(OPEN, 9, 1, 7, 0, 1, 0, 100), null);
});

test('one rifle headshot kills, body needs four', () => {
  let w = createWorld(DUEL);
  let h = hits(run(w, 1, { fire: true, pitch: aim(BODY.eyeStand + BODY.headAboveEye) }));
  assert.deepEqual([h[0].zone, h[0].damage, h[0].killed], ['head', 160, true]);
  w = createWorld(DUEL);
  const kill: boolean[] = [];
  for (let i = 0; i < 4; i++) { kill.push(hits(run(w, 1, { fire: true, pitch: aim(0.9) }))[0].killed); run(w, 64, {}); }
  assert.deepEqual(kill, [false, false, false, true]);
});

test('crouching lowers the head hitbox', () => {
  const w = createWorld(DUEL);
  w.players[1].crouch = 1;
  assert.ok(eyeHeight(w.players[1]) < 1);
});

test('fire rate matches the table and pistols need a new press', () => {
  const w = createWorld(DUEL);
  assert.equal(shots(run(w, 2 * TICK_RATE, { fire: true, yaw: 1 })).length, 20);
  const p = createWorld(DUEL);
  run(p, 40, { slot: 1 });
  assert.equal(shots(run(p, 64, { fire: true })).length, 1);
});

test('reload takes its time, refills, and is cancelled by switching', () => {
  const w = createWorld(DUEL);
  run(w, 1, { fire: true });
  run(w, 1, { reload: true });
  run(w, 100, { fire: true });
  assert.equal(me(w).ammo[0], 29);
  run(w, 1, { slot: 1 });
  run(w, 200, {});
  assert.equal(me(w).ammo[0], 29);
  run(w, 50, { slot: 0 });
  run(w, 1, { reload: true });
  run(w, Math.ceil(2.5 * TICK_RATE) + 1, {});
  assert.equal(me(w).ammo[0], 30);
});

test('recoil climbs first, stays within bounds, and resets', () => {
  assert.deepEqual(recoil(WEAPONS[0], 0), { up: 0, right: 0 });
  for (let i = 0; i < 30; i++) {
    const r = recoil(WEAPONS[0], i);
    if (i <= 6) assert.equal(r.right, 0);
    assert.ok(r.up <= 5.2 && Math.abs(r.right) <= 1.9);
  }
  const w = createWorld(DUEL);
  run(w, 64, { fire: true, yaw: 1 });
  run(w, 45, {});
  assert.equal(me(w).heat, 0);
});

test('state survives a JSON round trip and replays identically', () => {
  const script = (i: number): Partial<Command> => ({
    moveX: Math.sin(i / 9), moveY: Math.cos(i / 17), yaw: i / 40, fire: i % 60 < 30, jump: i % 90 === 0, crouch: i % 200 > 150,
  });
  const a = createWorld(RANGE);
  for (let i = 0; i < 300; i++) run(a, 1, script(i));
  const b: World = JSON.parse(JSON.stringify(a));
  for (let i = 300; i < 900; i++) { run(a, 1, script(i)); run(b, 1, script(i)); }
  assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(a)));
});

test('garbage commands cannot corrupt the state', () => {
  const w = createWorld(OPEN);
  run(w, 64, { moveX: 1e9, moveY: NaN, yaw: Infinity, pitch: NaN, slot: 99 });
  assert.ok(Math.hypot(me(w).vx, me(w).vz) <= MOVE.runSpeed + 0.01);
  assert.ok(Number.isFinite(me(w).x) && Number.isFinite(me(w).yaw));
});
