import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/server/room.ts';
import { Link } from './link.ts';

test('a full match plays out over a poor connection, then a new one starts', () => {
  const room = new Room('T', true, 2), l = new Link(room, 70, 50);
  let over = false, rounds = 0;
  for (let i = 0; i < 64 * 1100 && !(over && l.events.at(-1)?.type === 'round'); i++) {
    if (over && l.events.length > 200) l.events = l.events.slice(-50);
    l.frame({ moveY: i % 128 < 64 ? 1 : 0, yaw: i / 200 });
    over ||= l.events.some((e) => e.type === 'match-end');
    rounds = Math.max(rounds, room.world.match!.round);
    if (!over) assert.equal(l.net.world.match!.score.length, 2);
  }
  assert.ok(over && rounds >= 7);
  for (let i = 0; i < 64 * 14; i++) l.frame();
  assert.equal(room.world.match!.round, 1);
  assert.deepEqual(l.net.world.match!.score, [0, 0]);
  const perSecond = (l.bytes / l.snapshots) * 32;
  assert.ok(perSecond < 30_000, `${Math.round(perSecond)} bytes a second`);
  console.log(`# ${Math.round(perSecond / 1024)} KB/s down`);
});
