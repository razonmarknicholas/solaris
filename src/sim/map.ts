// The map is a grid of letters. Collision, bullets and the renderer all read this one grid,
// so what you see and what blocks a bullet cannot disagree.

export const CELL = 2;
export const WALL_HEIGHT = 4;

/** '.' floor, 'h' waist-high block, '1' crate, '2' double crate, '#' wall,
 *  'S' spawn, 'D' standing target, 'M' strafing target. */
const HEIGHT: Record<string, number> = { '.': 0, S: 0, D: 0, M: 0, h: 0.5, '1': 1, '2': 2, '#': WALL_HEIGHT };

export interface Spot { x: number; z: number; moving: boolean }
export interface GameMap {
  name: string;
  width: number;
  depth: number;
  heights: readonly number[];
  spawn: { x: number; z: number };
  targets: readonly Spot[];
}

export function parseMap(name: string, rows: readonly string[]): GameMap {
  const width = rows[0].length;
  const heights: number[] = [];
  const targets: Spot[] = [];
  let spawn: { x: number; z: number } | null = null;
  rows.forEach((row, cz) => {
    if (row.length !== width) throw new Error(`${name}: row ${cz} has ${row.length} cells, expected ${width}`);
    [...row].forEach((ch, cx) => {
      const h = HEIGHT[ch];
      if (h === undefined) throw new Error(`${name}: unknown cell '${ch}' at ${cx},${cz}`);
      heights.push(h);
      const x = (cx + 0.5) * CELL, z = (cz + 0.5) * CELL;
      if (ch === 'S') spawn = { x, z };
      if (ch === 'D' || ch === 'M') targets.push({ x, z, moving: ch === 'M' });
    });
  });
  if (!spawn) throw new Error(`${name}: no spawn`);
  return { name, width, depth: rows.length, heights, spawn, targets };
}

export function cellHeight(map: GameMap, cx: number, cz: number): number {
  if (cx < 0 || cz < 0 || cx >= map.width || cz >= map.depth) return WALL_HEIGHT;
  return map.heights[cz * map.width + cx];
}

export interface RayHit { t: number; nx: number; ny: number; nz: number }

/** First solid surface along a ray (direction must be unit length), or null. */
export function raycastMap(
  map: GameMap, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number,
): RayHit | null {
  let cx = Math.floor(ox / CELL), cz = Math.floor(oz / CELL);
  const sx = Math.sign(dx), sz = Math.sign(dz);
  const stepX = sx ? CELL / Math.abs(dx) : Infinity;
  const stepZ = sz ? CELL / Math.abs(dz) : Infinity;
  let nextX = sx ? ((cx + (sx > 0 ? 1 : 0)) * CELL - ox) / dx : Infinity;
  let nextZ = sz ? ((cz + (sz > 0 ? 1 : 0)) * CELL - oz) / dz : Infinity;
  let t = 0, nx = 0, nz = 0;
  for (;;) {
    const h = cellHeight(map, cx, cz);
    if (oy + dy * t < h) return { t, nx, ny: nx || nz ? 0 : 1, nz };
    if (dy < 0) {
      const top = (h - oy) / dy;
      if (top <= Math.min(nextX, nextZ)) return top <= maxT ? { t: top, nx: 0, ny: 1, nz: 0 } : null;
    }
    if (nextX < nextZ) { t = nextX; nextX += stepX; cx += sx; nx = -sx; nz = 0; }
    else { t = nextZ; nextZ += stepZ; cz += sz; nx = 0; nz = -sz; }
    if (t > maxT) return null;
    if (cx < -1 || cz < -1 || cx > map.width || cz > map.depth) return null;
  }
}

/** Practice range: three long lanes on the north side, a cover maze to the south. */
export const RANGE = parseMap('Aphelion range', [
  '########################',
  '#..........#...........#',
  '#.D....D...#..D....M...#',
  '#..........#...........#',
  '#...1......h......1....#',
  '#.......D..#...........#',
  '#..........#....2..D...#',
  '#.1........h....1......#',
  '#..........#...........#',
  '#....M.................#',
  '#..............1.......#',
  '#......................#',
  '#...h...S.........h....#',
  '####..####...####..#####',
  '#...........1..........#',
  '#..2....#......#...2...#',
  '#..1....#..D...#...1...#',
  '#.......##...###.......#',
  '#....D.............D...#',
  '########################',
]);
