// How much of one processor core a room full of people costs. Usage: npm run load -- [people] [seconds]
import { Room } from '../src/server/room.ts';
import { packCommand } from '../src/net/protocol.ts';
import { IDLE } from '../src/sim/world.ts';

const people = Number(process.argv[2] ?? 10), seconds = Number(process.argv[3] ?? 120), room = new Room('LOAD', true);
let bytes = 0;
const guests = Array.from({ length: people }, (_, i) => room.join(`P${i}`, i % 4, (m) => { bytes += JSON.stringify(m).length; })!);
const start = performance.now(), slowest = { ms: 0 };
for (let i = 1; i <= seconds * 64; i++) {
  const t = performance.now();
  guests.forEach((g, n) => room.receive(g, i, [packCommand({ ...IDLE, moveY: 1, yaw: Math.sin(i / 90 + n) * 3, fire: i % 40 < 12, at: i - 6 })]));
  room.tick();
  if (i > 64) slowest.ms = Math.max(slowest.ms, performance.now() - t);
}
const spent = (performance.now() - start) / 1000;
console.log(`${people} people: ${((spent / seconds) * 100).toFixed(1)}% of one core, slowest tick ${slowest.ms.toFixed(1)} of 15.6 ms, ${(bytes / people / seconds / 1024).toFixed(1)} KB/s to each`);
