// Writes each map's generated geometry to a folder, for the light baker.
import { mkdirSync, writeFileSync } from 'node:fs';
import { SUN_DIR, buildGeometry } from '../../src/client/mapgeo.ts';
import { APHELION, RANGE } from '../../src/sim/map.ts';

const out = process.argv[2];
for (const [name, map] of [['aphelion', APHELION], ['range', RANGE]] as const) {
  const g = buildGeometry(map), dir = `${out}/${name}`;
  mkdirSync(dir, { recursive: true });
  for (const part of ['solid', 'far'] as const) for (const [k, a] of Object.entries(g[part])) writeFileSync(`${dir}/${part}.${k}`, new Uint8Array((a as Float32Array).buffer));
  writeFileSync(`${dir}/quads`, new Uint8Array(g.quads.buffer));
  writeFileSync(`${dir}/map.json`, JSON.stringify({ size: g.lightSize, sun: SUN_DIR, props: g.props }));
}
