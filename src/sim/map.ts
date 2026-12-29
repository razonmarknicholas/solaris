// The map is a grid of letters. Collision, bullets and the renderer all read this one grid,
// so what you see and what blocks a bullet cannot disagree.

export const CELL = 2;
export const WALL_HEIGHT = 4;

/** '.' floor, 'h' waist-high block, '1' crate, '2' double crate, '#' wall.
 *  Range: 'S' spawn, 'D' standing target, 'M' strafing target.
 *  Match: 'A' 'B' bomb sites, 't' 'c' attack and defence start zones, 'T' 'C' their spawn points. */
const HEIGHT: Record<string, number> = {
  '.': 0, S: 0, D: 0, M: 0, A: 0, B: 0, t: 0, T: 0, c: 0, C: 0, h: 0.5, '1': 1, '2': 2, '#': WALL_HEIGHT,
};

export interface Spot { x: number; z: number; moving: boolean }
export interface GameMap {
  name: string;
  width: number;
  depth: number;
  /** One letter per cell, row by row. */
  cells: string;
  heights: readonly number[];
  spawn: { x: number; z: number };
  targets: readonly Spot[];
  attackSpawns: readonly Spot[];
  defendSpawns: readonly Spot[];
  /** Cells that bots pass through on the way to each site. The last one is the connector from the middle. */
  lanes: { A: readonly number[]; B: readonly number[] };
}

export function parseMap(name: string, rows: readonly string[], lanes: { A: [number, number][]; B: [number, number][] } = { A: [], B: [] }): GameMap {
  const width = rows[0].length;
  const heights: number[] = [];
  const spots: Record<string, Spot[]> = { S: [], D: [], M: [], T: [], C: [] };
  rows.forEach((row, cz) => {
    if (row.length !== width) throw new Error(`${name}: row ${cz} has ${row.length} cells, expected ${width}`);
    [...row].forEach((ch, cx) => {
      const h = HEIGHT[ch];
      if (h === undefined) throw new Error(`${name}: unknown cell '${ch}' at ${cx},${cz}`);
      heights.push(h);
      spots[ch]?.push({ x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL, moving: ch === 'M' });
    });
  });
  const spawn = spots.S[0] ?? spots.T[0];
  if (!spawn) throw new Error(`${name}: no spawn`);
  const index = (list: [number, number][]) => list.map(([cx, cz]) => cz * width + cx);
  return {
    name, width, depth: rows.length, cells: rows.join(''), heights, spawn: { x: spawn.x, z: spawn.z },
    targets: [...spots.D, ...spots.M], attackSpawns: spots.T, defendSpawns: spots.C,
    lanes: { A: index(lanes.A), B: index(lanes.B) },
  };
}

export const cellAt = (map: GameMap, x: number, z: number): number => Math.floor(z / CELL) * map.width + Math.floor(x / CELL);
export const letterAt = (map: GameMap, x: number, z: number): string => map.cells[cellAt(map, x, z)] ?? '#';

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

/** First match map. Defence starts north, attack starts south, A is west and B is east. */
export const APHELION = parseMap('Aphelion', [
  '################################',
  '###########ccccCccccc###########',
  '###########cCcCccCcCc###########',
  '########...cccccccccc...########',
  '#..........###....###..........#',
  '#..2AAAA..####....####..BB2BB..#',
  '#..AA1AA..####....####..BBBBB..#',
  '#..AAAAA..####....####..BBBB1..#',
  '#..AAAAA..####....####..1BBBB..#',
  '#......h..###......###.........#',
  '#.........###.####.###.........#',
  '##....##..###......###..##....##',
  '##....##...........###..##....##',
  '##....##.......21..###..##....##',
  '##....#######...........##....##',
  '##....#######...........##....##',
  '##...1#######h.....#######....##',
  '##....#########..#########1...##',
  '##....#######......#######....##',
  '##....########....########....##',
  '##.........###....###.........##',
  '##.........###....###.........##',
  '##.........###....###.........##',
  '#########tttttttttttttt#########',
  '#########ttttttTttttttt#########',
  '#########tttTtTttTtTttt#########',
  '#########tttttttttttttt#########',
  '################################',
], { A: [[3, 14], [10, 12]], B: [[28, 14], [21, 14]] });
