// The shape of a map: everything you see, generated from the same grid the rules use.
// It is pure data, so the game and the light baker (scripts/bake) build exactly the same thing.
// Dressing never stands more than 16 cm proud of what stops a bullet.
import { CELL, DOOR_HEIGHT, WALL_HEIGHT, cellHeight } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';

export type V3 = readonly [number, number, number];
type RGB = V3;
/** Texture layers. Colours below multiply a neutral texture. */
export const LAYERS = ['floor', 'block', 'plaster', 'wood', 'metal', 'rough', 'site', 'banner', 'sign'] as const;
const FLOOR = 0, BLOCK = 1, PLASTER = 2, WOOD = 3, METAL = 4, ROUGH = 5, SITE = 6, BANNER = 7, SIGN = 8;
/** Metres covered by one repeat. */
const REPEAT = [3.4, 3, 3, 1.9, 2, 2.4, 3.2, 1, 1];
/** Towards the sun. */
export const SUN_DIR: V3 = [-0.4897, 0.5299, -0.6923];

const PALE: RGB = [0.66, 0.6, 0.5], STONE: RGB = [0.56, 0.5, 0.42], DARK: RGB = [0.2, 0.2, 0.2], BRONZE: RGB = [0.4, 0.23, 0.1];
const PLANK: RGB = [0.42, 0.25, 0.13], FRAME: RGB = [0.3, 0.17, 0.085], GLASS: RGB = [0.025, 0.04, 0.05];
interface Region { wall: RGB; accent: RGB; cloth: RGB }
/** Each part of the map has its own accent, so a glance at any wall tells you where you are. */
const WEST: Region = { wall: [0.62, 0.36, 0.24], accent: [0.55, 0.12, 0.05], cloth: [0.58, 0.1, 0.04] };
const EAST: Region = { wall: [0.3, 0.45, 0.43], accent: [0.03, 0.2, 0.22], cloth: [0.02, 0.23, 0.25] };
const MIDDLE: Region = { wall: [0.64, 0.52, 0.36], accent: [0.6, 0.34, 0.07], cloth: [0.6, 0.33, 0.05] };
const regionOf = (map: GameMap, cx: number): Region => (!map.attackSpawns.length ? MIDDLE : cx < 12 ? WEST : cx > 23 ? EAST : MIDDLE);

export interface Placed { kind: string; at: V3; yaw: number; scale: V3 }
export interface Geometry { position: Float32Array; normal: Float32Array; color: Float32Array; uvw: Float32Array; light: Float32Array; index: Uint32Array }
export interface MapGeometry { solid: Geometry; far: Geometry; lightSize: number; quads: Float32Array; props: Placed[] }

const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

class Shape {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly col: number[] = []; readonly uvw: number[] = []; readonly index: number[] = [];
  /** Two edge lengths per quad, for the lightmap. */
  readonly size: [number, number][] = [];

  /** A corner and two edges. The face looks along e2 × e1. */
  quad(o: V3, e1: V3, e2: V3, color: RGB, layer: number, turn = false): void {
    const whole = layer >= BANNER; // these pictures fill their quad once
    const n = [e2[1] * e1[2] - e2[2] * e1[1], e2[2] * e1[0] - e2[0] * e1[2], e2[0] * e1[1] - e2[1] * e1[0]], len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-7) return;
    const base = this.pos.length / 3, r = REPEAT[layer], flat = Math.abs(n[1]) > 0.7 * len, alongX = Math.abs(n[2]) > Math.abs(n[0]);
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const x = o[0] + e1[0] * u + e2[0] * v, y = o[1] + e1[1] * u + e2[1] * v, z = o[2] + e1[2] * u + e2[2] * v;
      this.pos.push(x, y, z); this.nor.push(n[0] / len, n[1] / len, n[2] / len); this.col.push(...color);
      const s = (flat ? x : alongX ? x : z) / r, t = (flat ? z : -y) / r;
      if (whole) this.uvw.push(u, v, layer); else this.uvw.push(turn ? t : s, turn ? s : t, layer);
    }
    this.index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    this.size.push([Math.hypot(...e1), Math.hypot(...e2)]);
  }

  /** Scenery out of reach: rings of points around an axis. */
  lathe(cx: number, cz: number, rings: readonly [r: number, y: number][], sides: number, color: RGB, layer: number): void {
    for (let k = 0; k < rings.length - 1; k++) {
      const [r0, y0] = rings[k], [r1, y1] = rings[k + 1], base = this.pos.length / 3, l = Math.hypot(r1 - r0, y1 - y0) || 1, ny = (r0 - r1) / l, nr = (y1 - y0) / l;
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        for (const [r, y] of [[r0, y0], [r1, y1]]) {
          this.pos.push(cx + c * r, y, cz + s * r); this.nor.push(c * nr, ny, s * nr); this.col.push(...color);
          this.uvw.push((a * Math.max(r0, r1)) / REPEAT[layer], y / REPEAT[layer], layer);
        }
        if (i < sides) { const j = base + i * 2; this.index.push(j, j + 1, j + 2, j + 2, j + 1, j + 3); }
      }
    }
  }

  build(): Geometry {
    return { position: new Float32Array(this.pos), normal: new Float32Array(this.nor), color: new Float32Array(this.col), uvw: new Float32Array(this.uvw), light: new Float32Array((this.pos.length / 3) * 2), index: new Uint32Array(this.index) };
  }
}

/** A stretch of flat wall with its own axes: u runs along it, y is up, out is towards the viewer. */
class Face {
  private s: Shape; private o: V3; private a: V3; private n: V3; readonly length: number;
  constructor(s: Shape, o: V3, a: V3, n: V3, length: number) { this.s = s; this.o = o; this.a = a; this.n = n; this.length = length; }
  at(u: number, y: number, out: number): V3 { return [this.o[0] + this.a[0] * u + this.n[0] * out, y, this.o[2] + this.a[2] * u + this.n[2] * out]; }
  private edge(du: number, dy: number, dout: number): V3 { return [this.a[0] * du + this.n[0] * dout, dy, this.a[2] * du + this.n[2] * dout]; }
  panel(u0: number, u1: number, y0: number, y1: number, out: number, c: RGB, layer: number, turn = false): void {
    if (y1 > y0 && u1 > u0) this.s.quad(this.at(u0, y1, out), this.edge(u1 - u0, 0, 0), [0, y0 - y1, 0], c, layer, turn);
  }
  /** A block standing on the wall from `from` to `out`. */
  slab(u0: number, u1: number, y0: number, y1: number, out: number, c: RGB, layer: number, o: { from?: number; ends?: [boolean, boolean]; top?: boolean; bottom?: boolean; turn?: boolean } = {}): void {
    if (y1 <= y0 || u1 <= u0) return;
    const { from = 0, ends = [true, true], top = true, bottom = true, turn = false } = o, d = out - from;
    this.panel(u0, u1, y0, y1, out, c, layer, turn);
    if (top) this.s.quad(this.at(u0, y1, from), this.edge(u1 - u0, 0, 0), this.edge(0, 0, d), c, layer, turn);
    if (bottom) this.s.quad(this.at(u0, y0, out), this.edge(u1 - u0, 0, 0), this.edge(0, 0, -d), c, layer, turn);
    if (ends[0]) this.s.quad(this.at(u0, y1, from), this.edge(0, 0, d), [0, y0 - y1, 0], c, layer, turn);
    if (ends[1]) this.s.quad(this.at(u1, y1, out), this.edge(0, 0, -d), [0, y0 - y1, 0], c, layer, turn);
  }
}

export function buildGeometry(map: GameMap): MapGeometry {
  const s = new Shape(), props: Placed[] = [], W = map.width, D = map.depth;
  const inside = (cx: number, cz: number) => cx >= 0 && cz >= 0 && cx < W && cz < D;
  const letter = (cx: number, cz: number) => (inside(cx, cz) ? map.cells[cz * W + cx] : '#');
  const vary = (a: number, b: number) => { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5; return n - Math.floor(n); };
  const isCrate = (ch: string) => ch === '1' || ch === '2';

  // Ground and tops, joined into the largest rectangles that look the same.
  const kind = (cx: number, cz: number) => {
    const ch = letter(cx, cz);
    if (ch === '#' || ch === 'o' || isCrate(ch)) return '';
    return ch === 'A' || ch === 'B' ? 'site' : ch === 'h' ? `h${cx}.${cz}` : /[uvp]/.test(ch) ? ch : 'floor';
  };
  const done = new Set<number>();
  for (let cz = 0; cz < D; cz++) for (let cx = 0; cx < W; cx++) {
    const k = kind(cx, cz);
    if (!k || done.has(cz * W + cx)) continue;
    let w = 1, d = 1;
    while (w < 8 && cx + w < W && kind(cx + w, cz) === k && !done.has(cz * W + cx + w)) w++;
    grow: while (d < 8 && cz + d < D) { for (let i = 0; i < w; i++) if (kind(cx + i, cz + d) !== k || done.has((cz + d) * W + cx + i)) break grow; d++; }
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) done.add((cz + j) * W + cx + i);
    const y = cellHeight(map, cx, cz), bench = k[0] === 'h';
    if (!bench) s.quad([cx * CELL, y, cz * CELL], [w * CELL, 0, 0], [0, 0, d * CELL], k === 'site' ? [0.62, 0.42, 0.27] : /[uvp]/.test(k) ? PALE : STONE, k === 'site' ? SITE : FLOOR);
  }

  // Sides, as runs along each row of cells.
  const DIRS: readonly [dx: number, dz: number][] = [[0, 1], [0, -1], [1, 0], [-1, 0]];
  for (const [dx, dz] of DIRS) {
    const a: V3 = [dz, 0, -dx], n: V3 = [dx, 0, dz]; // walking along `a` keeps the wall on the left hand's back
    const step = dz !== 0 ? [dz, 0] : [0, -dx];
    const same = (ax: number, az: number, bx: number, bz: number) => {
      const p = letter(ax, az), q = letter(bx, bz);
      return p === q && !isCrate(p) && p !== 'h' && exposed(bx, bz) && cellHeight(map, ax + dx, az + dz) === cellHeight(map, bx + dx, bz + dz) && letter(ax + dx, az + dz) === 'n' === (letter(bx + dx, bz + dz) === 'n') && regionOf(map, ax + dx) === regionOf(map, bx + dx);
    };
    const exposed = (cx: number, cz: number) => inside(cx, cz) && inside(cx + dx, cz + dz) && cellHeight(map, cx, cz) > cellHeight(map, cx + dx, cz + dz);
    for (let cz = 0; cz < D; cz++) for (let cx = 0; cx < W; cx++) {
      if (!exposed(cx, cz) || (inside(cx - step[0], cz - step[1]) && exposed(cx - step[0], cz - step[1]) && same(cx - step[0], cz - step[1], cx, cz))) continue;
      let len = 1;
      while (same(cx + step[0] * (len - 1), cz + step[1] * (len - 1), cx + step[0] * len, cz + step[1] * len)) len++;
      const ex = cx + step[0] * (len - 1), ez = cz + step[1] * (len - 1);
      const x0 = (cx + (dx > 0 || (dz < 0) ? 1 : 0)) * CELL, z0 = (cz + (dz > 0 || dx > 0 ? 1 : 0)) * CELL;
      const face = new Face(s, [x0, 0, z0], a, n, len * CELL), h = cellHeight(map, cx, cz), low = cellHeight(map, cx + dx, cz + dz), ch = letter(cx, cz), region = regionOf(map, cx + dx);
      /** An outer corner at either end: blocks along x wrap around it so that no notch is left. */
      const outer = (bx: number, bz: number, sx: number, sz: number): boolean => cellHeight(map, bx + sx + dx, bz + sz + dz) < h && cellHeight(map, bx + sx, bz + sz) < h && inside(bx + sx, bz + sz);
      const e0 = outer(cx, cz, -step[0], -step[1]), e1 = outer(ex, ez, step[0], step[1]), wrap = dz !== 0;
      const L = face.length, run = (y0: number, y1: number, out: number, c: RGB, layer: number, turn = false) =>
        face.slab(e0 && wrap ? -out : 0, e1 && wrap ? L + out : L, y0, y1, out, c, layer, { ends: [e0, e1], turn });
      if (ch === '#') dressWall(face, run, low, region, letter(cx + dx, cz + dz) === 'n', vary(cx + dx * 3, cz + dz * 5), props, [dx, dz], !!map.attackSpawns.length);
      else if (ch === 'o') {
        // The sundial tower: pale masonry, carved ribs, and the eclipse in each face.
        face.panel(0, L, Math.max(low, 0.5), 4.6, 0, mul(MIDDLE.wall, 1.1), BLOCK);
        run(low, 0.5, 0.1, mul(PALE, 0.8), ROUGH); run(4.6, WALL_HEIGHT, 0.12, PALE, PLASTER);
        for (const u of [0.18, 0.5, 0.82, L - 0.82, L - 0.5, L - 0.18]) face.slab(u - 0.1, u + 0.1, 0.5, 4.6, 0.07, PALE, PLASTER, { top: false, bottom: false, turn: true });
        face.slab(L / 2 - 0.72, L / 2 + 0.72, 1.2, 4.2, 0.05, PALE, PLASTER);
        face.panel(L / 2 - 0.62, L / 2 + 0.62, 1.38, 3.93, 0.07, [0.06, 0.24, 0.24], BANNER);
      } else if (isCrate(ch)) {
        for (let y = h; y > low + 0.01; y -= 1) crateSide(face, Math.max(low, y - 1), y, vary(cx * 2 + dx, cz + y * 3 + dz));
      } else {
        const bench = ch === 'h', cap = bench ? 0.12 : 0.07;
        face.panel(0, L, low, h - cap, 0, bench ? mul(PALE, 0.9) : PALE, BLOCK);
        run(h - cap, h, 0.035, bench ? region.accent : mul(PALE, 1.1), bench ? METAL : PLASTER);
        if (bench) run(low, low + 0.07, 0.03, DARK, ROUGH);
      }
    }
  }

  for (let cz = 0; cz < D; cz++) for (let cx = 0; cx < W; cx++) {
    const ch = letter(cx, cz), x = cx * CELL, z = cz * CELL, h = cellHeight(map, cx, cz);
    if (isCrate(ch)) crateTop(s, x, h, z, vary(cx, cz));
    if (ch === 'h') s.quad([x, h, z], [CELL, 0, 0], [0, 0, CELL], regionOf(map, cx).accent, METAL);
    if (ch === 'n') doorway(s, map, cx, cz, regionOf(map, cx));
  }

  if (map.attackSpawns.length) s.quad([34.7, 4.27, 44.03], [2.6, 0, 0], [0, -0.62, 0], [0.05, 0.09, 0.1], SIGN);

  const far = new Shape();
  scenery(far, map, props);
  const solid = s.build(), { size, rects } = pack(s.size, map.attackSpawns.length ? 2048 : 1024);
  // Corners sit on texel centres, so neighbouring faces sample the same light along a shared edge.
  rects.forEach(([x, y, w, h], q) => {
    const u0 = (x + 0.5) / size, u1 = (x + w - 0.5) / size, v0 = (y + 0.5) / size, v1 = (y + h - 0.5) / size;
    solid.light.set([u0, v0, u1, v0, u0, v1, u1, v1], q * 8);
  });
  return { solid, far: far.build(), lightSize: size, quads: new Float32Array(rects.flat()), props };
}

type Run = (y0: number, y1: number, out: number, c: RGB, layer: number, turn?: boolean) => void;
function dressWall(f: Face, run: Run, low: number, region: Region, inDoor: boolean, luck: number, props: Placed[], [dx, dz]: readonly [number, number], match: boolean): void {
  const L = f.length;
  if (inDoor) { // the jamb of a doorway
    f.panel(0, L, 0.55, DOOR_HEIGHT, 0, mul(PALE, 0.95), PLASTER); run(low, 0.55, 0.05, mul(PALE, 0.55), ROUGH);
    return;
  }
  const foot = low < 0.6 ? 0.6 : low;
  f.panel(0, L, foot, 4.3, 0, region.wall, BLOCK);
  if (low < 0.6) { run(low, 0.54, 0.05, mul(PALE, 0.62), ROUGH); run(0.54, 0.6, 0.075, mul(PALE, 0.95), PLASTER); }
  run(4.3, 4.42, 0.035, region.accent, PLASTER);
  run(4.42, 4.62, 0.075, PALE, PLASTER); run(4.62, WALL_HEIGHT, 0.14, mul(PALE, 1.08), PLASTER);
  if (L < 4) return;

  // Bays of about four metres between pilasters, each with something in it or nothing.
  const bays = Math.max(1, Math.round(L / 4)), w = L / bays, yaw = Math.atan2(dx, dz);
  for (let i = 0; i <= bays; i++) {
    const u = Math.min(L - 0.2, Math.max(0.2, i * w));
    f.slab(u - 0.2, u + 0.2, foot, 4.1, 0.05, mul(PALE, 0.98), PLASTER, { top: false, bottom: false });
    f.slab(u - 0.25, u + 0.25, 4.1, 4.3, 0.085, mul(PALE, 1.05), PLASTER, { top: false });
  }
  for (let i = 0; i < bays; i++) {
    const u = (i + 0.5) * w, roll = (luck * 7.13 + i * 0.381) % 1, prop = (kind: string, y: number, scale: V3 = [1, 1, 1], du = 0) => props.push({ kind, at: f.at(u + du, y, 0), yaw, scale });
    if (roll < 0.24) { // window
      const [a, b, y0, y1] = [u - 0.55, u + 0.55, 1.75, 3.45];
      f.panel(a, b, y0, y1, 0.012, GLASS, METAL);
      f.slab(a - 0.1, b + 0.1, y1, y1 + 0.14, 0.09, PALE, PLASTER); f.slab(a - 0.14, b + 0.14, y0 - 0.1, y0, 0.13, PALE, PLASTER);
      f.slab(a - 0.1, a, y0, y1, 0.06, PALE, PLASTER, { top: false, bottom: false }); f.slab(b, b + 0.1, y0, y1, 0.06, PALE, PLASTER, { top: false, bottom: false });
      f.slab(u - 0.025, u + 0.025, y0, y1, 0.035, BRONZE, METAL, { top: false, bottom: false }); f.slab(a, u - 0.025, 2.75, 2.8, 0.035, BRONZE, METAL, { ends: [false, false] }); f.slab(u + 0.025, b, 2.75, 2.8, 0.035, BRONZE, METAL, { ends: [false, false] });
    } else if (roll < 0.42) { // banner
      f.slab(u - 0.75, u + 0.75, 3.93, 3.99, 0.13, BRONZE, METAL);
      f.panel(u - 0.62, u + 0.62, 1.38, 3.93, 0.07, region.cloth, BANNER);
      for (const q of [u - 0.62, u + 0.62]) f.slab(q - 0.006, q + 0.006, 1.38, 3.93, 0.071, mul(region.cloth, 0.7), PLASTER, { from: 0.05, top: false });
    } else if (roll < 0.62) prop('lamp', 2.55, [1.25, 1.25, 1.25]);
    else if (roll < 0.7 && match) { for (let k = 0; k < 5; k++) prop('pipe', 0.43 + k * 0.859, [1, 1, 1], w * 0.32); }
    else if (roll < 0.78 && match) { prop('camera', 3.7); }
    else if (roll < 0.86 && low === 0 && match) prop('door', 0, [0.95, 0.95, 0.42]);
  }
}

function crateSide(f: Face, y0: number, y1: number, luck: number): void {
  const L = f.length, b = 0.13, plank = mul(PLANK, 0.8 + luck * 0.4), frame = mul(FRAME, 0.85 + luck * 0.3), inset = -0.035;
  for (let i = 0; i < 4; i++) { const h = (y1 - y0) / 4; f.panel(0.02, L - 0.02, y0 + i * h, y0 + (i + 1) * h, inset + ((i * 7) % 3) * 0.004, mul(plank, 0.88 + ((i * 5 + luck * 9) % 1) * 0.24), WOOD); }
  f.slab(0, L, y1 - b, y1, 0, frame, WOOD, { from: inset, ends: [false, false], top: false }); f.slab(0, L, y0, y0 + b, 0, frame, WOOD, { from: inset, ends: [false, false], bottom: false });
  for (const u of [0, L / 2 - b / 2, L - b]) f.slab(u, u + b, y0 + b, y1 - b, 0, frame, WOOD, { from: inset, top: false, bottom: false, turn: true });
}
function crateTop(s: Shape, x: number, y: number, z: number, luck: number): void {
  const n = 7, w = CELL / n;
  for (let i = 0; i < n; i++) s.quad([x + i * w, y, z], [w, 0, 0], [0, 0, CELL], mul(PLANK, 0.8 + ((luck * 5 + i * 0.37) % 1) * 0.4), WOOD, true);
}

function doorway(s: Shape, map: GameMap, cx: number, cz: number, region: Region): void {
  const x = cx * CELL, z = cz * CELL, same = (a: number, b: number) => map.cells[b * map.width + a] === 'n';
  s.quad([x, DOOR_HEIGHT, z + CELL], [CELL, 0, 0], [0, 0, -CELL], mul(PALE, 0.85), PLASTER);
  for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    if (same(cx + dx, cz + dz) || cellHeight(map, cx + dx, cz + dz) >= WALL_HEIGHT) continue;
    const f = new Face(s, [x + (dx > 0 || dz < 0 ? CELL : 0), 0, z + (dz > 0 || dx > 0 ? CELL : 0)], [dz, 0, -dx], [dx, 0, dz], CELL), flat = { ends: [false, false] as [boolean, boolean] };
    f.panel(0, CELL, DOOR_HEIGHT + 0.34, 4.3, 0, region.wall, BLOCK);
    f.slab(0, CELL, DOOR_HEIGHT, DOOR_HEIGHT + 0.34, 0.09, mul(PALE, 1.05), PLASTER, flat); f.slab(0, CELL, DOOR_HEIGHT + 0.34, DOOR_HEIGHT + 0.42, 0.13, region.accent, PLASTER, flat);
    f.slab(0, CELL, 4.3, 4.42, 0.035, region.accent, PLASTER, flat); f.slab(0, CELL, 4.42, 4.62, 0.075, PALE, PLASTER, flat); f.slab(0, CELL, 4.62, WALL_HEIGHT, 0.14, mul(PALE, 1.08), PLASTER, flat);
  }
}

/** Things past the walls that nobody can reach: a landmark for each side, and cliffs all around. */
function scenery(s: Shape, map: GameMap, props: Placed[]): void {
  const w = map.width * CELL, d = map.depth * CELL;
  s.quad([-90, -0.5, -90], [w + 180, 0, 0], [0, 0, d + 180], [0.42, 0.29, 0.19], ROUGH);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 + 0.13, near = i % 2, k = near ? 3.1 + ((i * 7) % 5) * 0.25 : 5 + ((i * 5) % 7) * 0.4;
    const away = near ? 25 : 46, x = w / 2 + Math.cos(a) * (w / 2 + away), z = d / 2 + Math.sin(a) * (d / 2 + away);
    props.push({ kind: 'cliff', at: [x, -2.5, z], yaw: Math.atan2(w / 2 - x, d / 2 - z) + ((i * 2.4) % 0.7) - 0.35, scale: [k * (i % 4 < 2 ? 1 : 1.2), k * (near ? 0.62 : 0.9), k] });
  }
  if (!map.attackSpawns.length) return;
  // West: the observatory dome, over A.
  const arc = (r: number, y: number, from: number, n: number): [number, number][] => Array.from({ length: n + 1 }, (_, i) => { const t = from + (i / n) * (Math.PI / 2 - from); return [Math.max(0.01, Math.cos(t) * r), y + Math.sin(t) * r]; });
  s.lathe(-8, 14, [[8.2, -0.5], [8.2, 1], [7.6, 1.2], [7.6, 8.2]], 36, WEST.wall, BLOCK);
  s.lathe(-8, 14, [[7.6, 8.2], [8.1, 8.3], [8.1, 8.8], [8.4, 9], [8.4, 9.5], [7.5, 9.6]], 36, PALE, PLASTER);
  s.lathe(-8, 14, arc(7.4, 9.6, 0, 9), 36, [0.5, 0.42, 0.3], METAL);
  for (let i = 0; i < 12; i++) { // ribs
    const t = (i / 12) * Math.PI * 2, arcs = arc(7.52, 9.6, 0, 9);
    for (let k = 0; k < arcs.length - 1; k++) {
      const [r0, y0] = arcs[k], [r1, y1] = arcs[k + 1], c = Math.cos(t), q = Math.sin(t), wide = 0.16;
      s.quad([-8 + c * r1 + q * wide, y1, 14 + q * r1 - c * wide], [-2 * q * wide, 0, 2 * c * wide], [c * (r0 - r1), y0 - y1, q * (r0 - r1)], BRONZE, METAL);
    }
  }
  // East: the signal tower, over B.
  s.lathe(w + 7, 18, [[3.4, -0.5], [2.9, 6], [2.5, 15], [2.3, 22]], 14, EAST.wall, BLOCK);
  for (const y of [6, 14]) s.lathe(w + 7, 18, [[2.5, y], [3.25, y + 0.1], [3.25, y + 0.5], [2.5, y + 0.6]], 14, PALE, PLASTER);
  s.lathe(w + 7, 18, [[2.3, 22], [3.5, 22.8], [3.5, 23.4], [2.4, 23.5]], 14, PALE, PLASTER);
  s.lathe(w + 7, 18, [[2, 23.5], [2, 26.2]], 14, GLASS, METAL);
  s.lathe(w + 7, 18, [[2.9, 26.2], [2.7, 26.6], [0.01, 29.6]], 14, BRONZE, METAL);
  // North: a great ring that frames the eclipse from the attackers' side.
  const R = 9, r = 0.55, seg = 56, tube = 8, at = (i: number, j: number): V3 => { const a = (i / seg) * Math.PI * 2, b = (j / tube) * Math.PI * 2, q = R + Math.cos(b) * r; return [w / 2 + Math.cos(a) * q, 11 + Math.sin(a) * q, -13 + Math.sin(b) * r * 1.5]; };
  for (let i = 0; i < seg; i++) for (let j = 0; j < tube; j++) { const o = at(i, j), p = at(i + 1, j), q = at(i, j + 1); s.quad(o, [p[0] - o[0], p[1] - o[1], p[2] - o[2]], [q[0] - o[0], q[1] - o[1], q[2] - o[2]], mul(BRONZE, 1.3), METAL); }
  s.lathe(w / 2, -13, [[4, -0.5], [3.6, 1.2], [2.6, 1.3], [2.4, 3.6], [0.01, 3.7]], 8, PALE, BLOCK);
}

/** Shelf packing. Tries densities from sharp to soft until everything fits a square. */
function pack(sizes: readonly [number, number][], size: number): { size: number; rects: [number, number, number, number][] } {
  for (let density = 26; ; density *= 0.96) {
    const px = sizes.map(([a, b]) => [Math.max(2, Math.ceil(a * density) + 1), Math.max(2, Math.ceil(b * density) + 1)]);
    const order = px.map((_, i) => i).sort((a, b) => px[b][1] - px[a][1] || a - b), rects: [number, number, number, number][] = [];
    let x = 1, y = 1, row = 0, ok = true;
    for (const i of order) {
      const [w, h] = px[i];
      if (w + 2 > size) { ok = false; break; }
      if (x + w + 1 > size) { x = 1; y += row + 2; row = 0; }
      if (y + h + 1 > size) { ok = false; break; }
      rects[i] = [x, y, w, h]; x += w + 2; row = Math.max(row, h);
    }
    if (ok) return { size, rects };
  }
}
