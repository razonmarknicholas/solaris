import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { Link } from './link.ts';
import { PROTOCOL, cleanName, packCommand, unpackCommand } from '../src/net/protocol.ts';
import type { ServerMessage } from '../src/net/protocol.ts';
import { Room } from '../src/server/room.ts';
import { startServer } from '../src/server/server.ts';
import { APHELION, cellAt } from '../src/sim/map.ts';
import { TICK } from '../src/sim/rules.ts';
import { IDLE } from '../src/sim/world.ts';
import type { Player } from '../src/sim/world.ts';

function still(room: Room, keep: number[] = []): void {
  for (const p of room.world.players) if (!keep.includes(p.id)) { p.kind = 'human'; p.mind = null; }
}
/** Stand two players at either end of an open line, the target free to strafe. */
function duel(room: Room, a: Player, b: Player, gap = 12): void {
  const free = (x: number, z: number) => APHELION.heights[cellAt(APHELION, x, z)] === 0;
  for (let c = 0; c < APHELION.cells.length; c++) {
    const x = (c % APHELION.width) * 2 + 1, z = Math.floor(c / APHELION.width) * 2 + 1;
    if (![-2, 0, 2].every((o) => Array.from({ length: gap / 2 + 1 }, (_, i) => i).every((i) => x + o > 0 && x + o < APHELION.width * 2 && z - i * 2 > 0 && free(x + o, z - i * 2)))) continue;
    Object.assign(a, { x, z, y: 0, yaw: 0, vx: 0, vz: 0 }); Object.assign(b, { x, z: z - gap, y: 0, vx: 0, vz: 0 });
    for (const p of room.world.players) if (p !== a && p !== b) { p.x = x; p.z = z; p.alive = p.team === a.team ? false : p.alive; if (p.team !== a.team) p.alive = false; }
    room.world.match!.phase = 'live'; room.world.match!.timeLeft = 999;
    return;
  }
  throw new Error('no open line');
}

test('commands survive packing, and nonsense is refused', () => {
  const c = { ...IDLE, moveX: -0.5, yaw: 1.23456, pitch: -0.4, fire: true, drop: true, slot: 1, buy: 6, cast: 3, at: 120.5 };
  assert.deepEqual(unpackCommand(packCommand(c)), c);
  const ok = packCommand(IDLE);
  for (const bad of [null, {}, [], 'x', ok.slice(1), [...ok, 0], [NaN, ...ok.slice(1)], [1.5, ...ok.slice(1)], [...ok.slice(0, 5), 9, 0, 0, 0], ['1', ...ok.slice(1)]]) assert.equal(unpackCommand(bad), null);
  assert.equal(cleanName('<img src=x onerror=alert(1)>'), 'img srcx onerr');
  assert.equal(cleanName(42), 'Player');
});

test('walking, jumping and shooting is predicted exactly, whatever the ping', () => {
  for (const [lag, jitter] of [[0, 0], [60, 0], [90, 40]]) {
    const room = new Room('T', true), l = new Link(room, lag, jitter);
    still(room);
    for (let i = 0; i < 64 * 12; i++) {
      const s = i / 64;
      l.frame({ moveY: Math.sin(s * 2) > 0 ? 1 : -1, moveX: Math.sin(s * 3) > 0.3 ? 1 : 0, yaw: Math.sin(s) * 2, jump: i % 90 < 5, crouch: i % 200 > 150, fire: i % 100 > 60, slot: i % 300 === 0 ? 1 : -1 });
    }
    assert.ok(Math.hypot(l.body.x - APHELION.attackSpawns[0].x, l.body.z - APHELION.attackSpawns[0].z) > 0.5, 'moved');
    assert.ok(l.worst < 0.02, `lag ${lag}±${jitter}: corrected by ${l.worst.toFixed(3)} m`);
    assert.ok(l.net.ping >= lag * 2 && l.net.ping < lag * 2 + jitter * 2 + 90, `ping ${l.net.ping}`);
  }
});

test('a shot at what you see hits, even though the target has moved on', () => {
  for (const lag of [0, 50, 90]) {
    const room = new Room('T', true), l = new Link(room, lag);
    still(room);
    const me = l.body, foe = room.world.players.find((p) => p.team !== me.team)!;
    duel(room, me, foe);
    me.guns = [4, 1]; me.ammo = [5, 12]; me.slot = 0; // a scoped sniper has no spread
    foe.maxHp = foe.hp = 1e6;
    let shots = 0, hits = 0, gone = 0;
    const x0 = foe.x;
    for (let i = 0; i < 64 * 12; i++) {
      // Strafe the target by hand at running speed, back and forth.
      const s = (i * TICK * 4.6) % 9.2, was = foe.x;
      foe.x = x0 + (s < 4.6 ? s - 2.3 : 6.9 - s); foe.vx = (foe.x - was) / TICK;
      me.ammo[0] = 5;
      let fired = false;
      l.frame((net) => {
        const seen = net.world.players.find((p) => p.team !== net.world.players[0].team && p.y > -1), self = net.world.players[0];
        if (!seen) return { aim: true };
        const dx = seen.x - self.x, dz = seen.z - self.z;
        fired = i > 64 && i % 100 === 0;
        if (fired) { shots++; gone = Math.max(gone, Math.abs(seen.x - foe.x)); }
        return { aim: true, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(1.0 - 1.45, Math.hypot(dx, dz)), fire: fired };
      });
      hits += room.world.players[foe.id].hp < 1e6 ? 1 : 0; foe.hp = 1e6;
    }
    assert.ok(shots >= 6 && hits >= shots - 1, `lag ${lag}: ${hits} of ${shots}`);
    if (lag >= 50) assert.ok(gone > 0.4, `the target really had moved: ${gone}`);
  }
});

test('enemies out of sight, their money and the hidden flare are never sent', () => {
  const room = new Room('T', true), l = new Link(room, 0);
  for (let i = 0; i < 64 * 40; i++) l.frame({ moveY: 1 });
  const my = l.body.team, swap = (id: number) => (id === l.guest.seat ? 0 : id === 0 ? l.guest.seat : id);
  const foes = new Set(room.world.players.filter((p) => p.team !== my).map((p) => swap(p.id)));
  const prep = l.raw.slice(0, 20);
  assert.ok(prep.every((s) => s.p.every((r) => !foes.has(r[0]))), 'nobody is visible from the start zone');
  for (const s of l.raw) {
    for (const [id, c] of s.c ?? []) if (foes.has(id)) for (const k of ['credits', 'shield', 'gun', 'hp']) assert.ok(!(k in c), k);
    assert.ok(!('rng' in (s.me ?? {})) && !('mind' in (s.me ?? {})), 'secrets of the dice and bots stay on the server');
    assert.ok(!('plan' in (s.m ?? {})) && !('alert' in (s.m ?? {})));
  }
  const mates = l.raw.at(-1)!.p.filter((r) => !foes.has(r[0])).length;
  assert.equal(mates, 4);
});

test('an enemy in the open is sent, and one behind smoke or a wall is not', () => {
  const room = new Room('T', true), l = new Link(room, 0);
  still(room);
  const foe = room.world.players.find((p) => p.team !== l.body.team)!;
  duel(room, l.body, foe);
  const has = () => { for (let i = 0; i < 40; i++) l.frame(); return l.raw.at(-1)!.p.some((r) => r[1] === Math.round(foe.x * 100) && r[3] === Math.round(foe.z * 100)); };
  assert.ok(has());
  room.world.fields.push({ id: 999, kind: 'smoke', by: 0, team: 0, x: l.body.x, y: 0, z: l.body.z - 6, vx: 0, vy: 0, vz: 0, live: true, left: 99, hp: 0, ax: 0, az: 0, bx: 0, bz: 0 });
  assert.ok(!has());
  room.world.fields = [];
  assert.ok(has());
  Object.assign(foe, { x: APHELION.defendSpawns[0].x, z: APHELION.defendSpawns[0].z });
  Object.assign(l.body, { x: APHELION.attackSpawns[0].x, z: APHELION.attackSpawns[0].z });
  assert.ok(!has());
});

test('sending commands faster than real time does not make you faster', () => {
  const run = (rate: number) => {
    const room = new Room('T', true), l = new Link(room, 20);
    still(room);
    duel(room, l.body, room.world.players.find((p) => p.team !== l.body.team)!);
    const z = l.body.z;
    for (let i = 0; i < 64 * 3; i++) l.frame({ moveY: 1, walk: true }, rate);
    return z - l.body.z;
  };
  const fair = run(1), cheat = run(3);
  assert.ok(fair > 4 && cheat < fair * 1.12, `${fair} against ${cheat}`);
});

test('a bot takes over when someone leaves, and they get the same seat back', () => {
  const room = new Room('T', true), l = new Link(room, 0, 0, 2), other = new Link(room, 0);
  assert.notEqual(l.body.team, other.body.team);
  assert.deepEqual([l.body.kind, l.body.agent, l.body.credits, l.body.guns[0]], ['human', 2, 800, -1]);
  for (let i = 0; i < 64; i++) room.tick();
  room.drop(l.guest);
  assert.equal(l.body.kind, 'bot');
  for (let i = 0; i < 64; i++) room.tick();
  const back = room.rejoin(l.guest.token, () => {});
  assert.equal(back?.seat, l.guest.seat);
  assert.deepEqual([l.body.kind, l.body.name], ['human', 'Tester']);
  assert.equal(room.rejoin('wrong', () => {}), null);
});

test('over real sockets: join, private codes, bad input and reconnecting', async () => {
  const server = await startServer({ port: 0 });
  const url = `ws://localhost:${server.port}/play`;
  const dial = (join: object | string) => new Promise<{ ws: WebSocket; got: ServerMessage[]; closed: Promise<number> }>((ok) => {
    const ws = new WebSocket(url), got: ServerMessage[] = [], closed = new Promise<number>((r) => ws.on('close', r));
    ws.on('message', (d) => { got.push(JSON.parse(String(d))); if (got.length === 3 || got[0].t === 'no') ok({ ws, got, closed }); });
    ws.on('open', () => ws.send(typeof join === 'string' ? join : JSON.stringify({ t: 'join', v: PROTOCOL, name: 'Ana', agent: 1, room: '', token: '', ...join })));
    void closed.then(() => ok({ ws, got, closed }));
  });
  try {
    const status = await (await fetch(`http://localhost:${server.port}/status`)).json() as { solaris: number };
    assert.equal(status.solaris, PROTOCOL);
    const a = await dial({}), hi = a.got[0];
    assert.ok(hi.t === 'hi' && a.got[1].t === 's');
    const b = await dial({ room: 'NEW' }), code = b.got[0].t === 'hi' ? b.got[0].room : '';
    assert.match(code, /^[A-Z]{5}$/);
    const c = await dial({ room: code.toLowerCase() });
    assert.ok(c.got[0].t === 'hi' && c.got[0].room === code);
    assert.equal((await dial({ room: 'ZZZZZ' })).got[0].t, 'no');
    assert.equal((await dial({ v: 999 })).got[0].t, 'no');
    for (const junk of ['{', 'null', '[1,2]', '7', JSON.stringify({ t: 'x' })]) { const d = await dial(junk); if (d.ws.readyState === WebSocket.OPEN) { assert.fail(`accepted ${junk}`); } }
    a.ws.send(JSON.stringify([1, [1, 2]]));
    assert.equal(await a.closed, 1008);
    const again = await dial({ token: hi.token });
    assert.ok(again.got[0].t === 'hi' && again.got[0].token === hi.token);
    assert.equal(server.rooms.size, 2);
    const evil = new WebSocket(url, { origin: 'https://elsewhere.example' });
    await new Promise<void>((ok, bad) => { evil.on('error', () => ok()); evil.on('open', () => bad(new Error('foreign origin accepted'))); });
  } finally { await server.close(); }
});
