// npm run server. Settings come from the environment: PORT, LAG, MAX_ROOMS, ORIGINS (comma separated),
// and PROXY=1 when the host puts a proxy in front.
import { startServer } from './server.ts';

const s = await startServer({
  port: Number(process.env.PORT ?? 8080), lag: Number(process.env.LAG ?? 0), maxRooms: Number(process.env.MAX_ROOMS ?? 20),
  proxy: process.env.PROXY === '1',
  origins: process.env.ORIGINS?.split(',').filter(Boolean),
});
console.log(`Solaris server on http://localhost:${s.port}`);
setInterval(() => { if (s.rooms.size) console.log(`${s.rooms.size} rooms, ${[...s.rooms.values()].reduce((n, r) => n + r.people, 0)} players, ${(s.load() * 100).toFixed(1)}% of one core`); }, 30_000).unref();
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => { void s.close().then(() => process.exit(0)); });
