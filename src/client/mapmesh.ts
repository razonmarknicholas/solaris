// Builds the visible map from the grid and bakes sun, shadow and ambient occlusion into vertex
// colours once at load. At run time the whole map, scenery included, is one unlit draw call.
import * as THREE from 'three';
import { CELL, DOOR_HEIGHT, WALL_HEIGHT, cellHeight, raycastMap } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';
import floorTex from './tex/floor.webp';
import wallTex from './tex/wall.webp';
import plasterTex from './tex/plaster.webp';
import woodTex from './tex/wood.webp';
import metalTex from './tex/metal.webp';

export const SUN = new THREE.Vector3(-0.42, 0.42, -0.78).normalize();
const SUN_LIGHT = [1.02, 0.74, 0.48], SKY_LIGHT = [0.31, 0.39, 0.45], BOUNCE = [0.1, 0.075, 0.055];

type RGB = readonly [number, number, number];
type V3 = readonly [number, number, number];
const FLOOR = 0, BLOCK = 1, PLASTER = 2, WOOD = 3, METAL = 4;
/** Metres covered by one repeat of each texture. */
const REPEAT = [4, 4, 5, 2, 2];

const STONE: RGB = [0.84, 0.79, 0.7], PALE: RGB = [0.9, 0.86, 0.78], DARK: RGB = [0.34, 0.37, 0.38], BRONZE: RGB = [0.7, 0.46, 0.24];
const CRATE: RGB = [0.72, 0.52, 0.34], CRATE_EDGE: RGB = [0.42, 0.29, 0.19], SITE: RGB = [0.95, 0.68, 0.42];

/** Each part of the map has its own accent, so a glance at any wall tells you where you are. */
interface Region { wall: RGB; accent: RGB }
const WEST: Region = { wall: [0.85, 0.58, 0.43], accent: [0.86, 0.3, 0.17] };
const EAST: Region = { wall: [0.52, 0.7, 0.68], accent: [0.09, 0.46, 0.48] };
const MIDDLE: Region = { wall: [0.88, 0.79, 0.64], accent: [0.86, 0.6, 0.2] };
function regionOf(map: GameMap, cx: number): Region {
  if (!map.attackSpawns.length) return MIDDLE;
  return cx < 12 ? WEST : cx > 23 ? EAST : MIDDLE;
}

class Baker {
  readonly pos: number[] = []; readonly col: number[] = []; readonly uv: number[] = []; readonly index: number[] = [];
  private map: GameMap;
  private rays = hemisphere(8);
  constructor(map: GameMap) { this.map = map; }

  private light(x: number, y: number, z: number, n: THREE.Vector3, albedo: RGB, near: boolean): void {
    const facing = Math.max(0, n.dot(SUN));
    let sun = facing > 0 ? 1 : 0, open = 0.85;
    if (near) {
      if (facing > 0) {
        sun = 0;
        for (let i = 0; i < 4; i++) {
          const jx = (i & 1 ? 1 : -1) * 0.022, jy = (i & 2 ? 1 : -1) * 0.022;
          const d = DIR.set(SUN.x + jx, SUN.y + jy, SUN.z - jx).normalize();
          if (!raycastMap(this.map, x, y, z, d.x, d.y, d.z, 40)) sun += 0.25;
        }
      }
      const t = Math.abs(n.y) > 0.5 ? T.set(1, 0, 0) : T.set(0, 1, 0), b = B.crossVectors(n, t);
      open = 0;
      for (const [u, v, w] of this.rays) {
        const dx = t.x * u + b.x * v + n.x * w, dy = t.y * u + b.y * v + n.y * w, dz = t.z * u + b.z * v + n.z * w;
        const hit = raycastMap(this.map, x, y, z, dx, dy, dz, 5);
        open += hit ? hit.t / 5 : 1;
      }
      open = 0.3 + 0.7 * (open / this.rays.length);
    }
    for (let c = 0; c < 3; c++) this.col.push(albedo[c] * (SUN_LIGHT[c] * facing * sun + SKY_LIGHT[c] * open + BOUNCE[c]));
  }

  /** A subdivided parallelogram: a corner plus two edges. `size` is the lighting detail in metres. */
  face(o: V3, e1: V3, e2: V3, size: number, albedo: RGB, layer: number, near = true): void {
    const n = new THREE.Vector3(...e1).cross(B2.set(...e2)).negate().normalize();
    const a = Math.max(1, Math.round(Math.hypot(...e1) / size)), b = Math.max(1, Math.round(Math.hypot(...e2) / size)), base = this.pos.length / 3;
    const flat = Math.abs(n.y) > 0.5, r = REPEAT[layer], alongX = Math.abs(n.z) > Math.abs(n.x);
    const at = (k: 0 | 1 | 2, u: number, v: number) => o[k] + e1[k] * u + e2[k] * v;
    for (let j = 0; j <= b; j++) for (let i = 0; i <= a; i++) {
      const u = i / a, v = j / b, x = at(0, u, v), y = at(1, u, v), z = at(2, u, v);
      this.pos.push(x, y, z);
      this.uv.push(flat ? x / r : (alongX ? x : z) / r, flat ? z / r : y / r, layer);
      // Sample a little inside the face, so corners do not start their rays inside a neighbour.
      const s = 0.03, u2 = Math.min(1 - s, Math.max(s, u)), v2 = Math.min(1 - s, Math.max(s, v));
      this.light(at(0, u2, v2) + n.x * 0.02, at(1, u2, v2) + n.y * 0.02, at(2, u2, v2) + n.z * 0.02, n, albedo, near);
    }
    for (let j = 0; j < b; j++) for (let i = 0; i < a; i++) {
      const k = base + j * (a + 1) + i;
      this.index.push(k, k + a + 1, k + 1, k + 1, k + a + 1, k + a + 2);
    }
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, albedo: RGB, layer: number, size = 1, near = true): void {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    this.face([x0, y1, z0], [w, 0, 0], [0, 0, d], size, albedo, layer, near);
    if (y0 > 0) this.face([x0, y0, z1], [w, 0, 0], [0, 0, -d], size, albedo, layer, near);
    this.face([x0, y1, z1], [w, 0, 0], [0, -h, 0], size, albedo, layer, near);
    this.face([x1, y1, z0], [-w, 0, 0], [0, -h, 0], size, albedo, layer, near);
    this.face([x1, y1, z1], [0, 0, -d], [0, -h, 0], size, albedo, layer, near);
    this.face([x0, y1, z0], [0, 0, d], [0, -h, 0], size, albedo, layer, near);
  }

  /** Scenery beyond the walls: any Three.js shape, lit but not shadowed. */
  shape(g: THREE.BufferGeometry, albedo: RGB, layer: number): void {
    const flat = g.index ? g.toNonIndexed() : g, p = flat.attributes.position, base = this.pos.length / 3;
    flat.computeVertexNormals();
    const n = flat.attributes.normal, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.uv.push((p.getX(i) + p.getZ(i)) / 6, p.getY(i) / 6, layer);
      this.light(0, 0, 0, v.fromBufferAttribute(n, i), albedo, false);
      this.index.push(base + i);
    }
  }
}
const DIR = new THREE.Vector3(), T = new THREE.Vector3(), B = new THREE.Vector3(), B2 = new THREE.Vector3();
const scaled = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

export function buildMapMesh(map: GameMap): THREE.Mesh {
  const bake = new Baker(map);
  const letter = (cx: number, cz: number) => (cx < 0 || cz < 0 || cx >= map.width || cz >= map.depth ? '#' : map.cells[cz * map.width + cx]);
  /** Stable pseudo-random number per cell, for small variation. */
  const vary = (cx: number, cz: number) => { const n = Math.sin(cx * 127.1 + cz * 311.7) * 43758.5; return n - Math.floor(n); };

  for (let cz = 0; cz < map.depth; cz++) for (let cx = 0; cx < map.width; cx++) {
    const h = cellHeight(map, cx, cz), ch = letter(cx, cz), x = cx * CELL, z = cz * CELL, region = regionOf(map, cx);
    const crate = ch === '1' || ch === '2', wall = ch === '#';
    // Wall tops can never be seen from inside, so they are not drawn.
    if (h < WALL_HEIGHT) {
      const colour = ch === 'A' || ch === 'B' ? SITE : crate ? CRATE : ch === 'h' ? scaled(region.accent, 1.05) : /[uvp]/.test(ch) ? PALE : scaled(STONE, 0.97 + vary(cx, cz) * 0.06);
      bake.face([x, h, z], [CELL, 0, 0], [0, 0, CELL], h === 0 ? 0.25 : 0.5, colour, crate ? WOOD : ch === 'h' ? METAL : FLOOR);
    }
    if (ch === 'n') doorway(bake, map, cx, cz, region);
    if (h === 0) continue;

    const side = (dx: number, dz: number, ox: number, oz: number, ex: number, ez: number) => {
      const inside = cx + dx >= 0 && cz + dz >= 0 && cx + dx < map.width && cz + dz < map.depth;
      const low = inside ? cellHeight(map, cx + dx, cz + dz) : h;
      if (low >= h) return;
      /** A band of this side between two heights, optionally standing proud of it. */
      const band = (top: number, bottom: number, colour: RGB, layer: number, out = 0, from = 0, to = 1, size = 0.5) => {
        if (top <= bottom) return;
        bake.face([ox + dx * out + ex * from, top, oz + dz * out + ez * from], [ex * (to - from), 0, ez * (to - from)], [0, bottom - top, 0], size, colour, layer);
      };
      if (wall) {
        const own = regionOf(map, cx + dx);
        band(4.35, Math.max(low, 0.5), own.wall, BLOCK);
        band(0.5, low, DARK, PLASTER);
        band(4.62, 4.35, own.accent, PLASTER);
        band(h, 4.62, PALE, PLASTER, 0.14);
        bake.face([ox + dx * 0.14, 4.62, oz + dz * 0.14], [ex, 0, ez], [-dx * 0.14, 0, -dz * 0.14], 1, scaled(PALE, 0.6), PLASTER);
        if (vary(cx * 3 + dx, cz * 3 + dz) < 0.2 && low === 0) {
          band(3.75, 2.55, PALE, PLASTER, 0.02, 0.3, 0.7); band(3.62, 2.68, [0.1, 0.14, 0.16], PLASTER, 0.03, 0.345, 0.655);
        }
      } else if (ch === 'o') {
        band(h, Math.max(low, 0.4), BRONZE, METAL); band(0.4, low, DARK, PLASTER);
        band(3.3, 3.15, scaled(BRONZE, 1.6), METAL, 0.02); band(1.6, 1.45, scaled(BRONZE, 1.6), METAL, 0.02);
      } else if (crate) {
        for (let y = h; y > low + 0.01; y -= 1) {
          const bottom = Math.max(low, y - 1);
          band(y, bottom, scaled(CRATE, 0.92 + vary(cx, cz + y) * 0.16), WOOD);
          band(y, y - 0.1, CRATE_EDGE, WOOD, 0.012, 0, 1, 1); band(bottom + 0.1, bottom, CRATE_EDGE, WOOD, 0.012, 0, 1, 1);
          for (const s of [0, 0.475, 0.95]) band(y, bottom, CRATE_EDGE, WOOD, 0.014, s, s + 0.05, 1);
        }
      } else band(h, low, ch === 'h' ? region.accent : PALE, ch === 'h' ? METAL : BLOCK);
    };
    side(0, 1, x, z + CELL, CELL, 0);
    side(0, -1, x + CELL, z, -CELL, 0);
    side(1, 0, x + CELL, z + CELL, 0, -CELL);
    side(-1, 0, x, z, 0, CELL);
  }
  scenery(bake, map);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(bake.pos, 3));
  // Light can exceed 1 before it is multiplied by the texture, so keep it at half scale in 16 bits.
  g.setAttribute('color', new THREE.BufferAttribute(Uint16Array.from(bake.col, (c) => Math.min(65535, c * 32767)), 3, true));
  g.setAttribute('uvw', new THREE.Float32BufferAttribute(bake.uv, 3));
  g.setIndex(bake.index);
  const mesh = new THREE.Mesh(g, surface());
  mesh.matrixAutoUpdate = false;
  return mesh;
}

function doorway(bake: Baker, map: GameMap, cx: number, cz: number, region: Region): void {
  const x = cx * CELL, z = cz * CELL, D = DOOR_HEIGHT, out = 0.1;
  const same = (a: number, b: number) => map.cells[b * map.width + a] === 'n';
  bake.face([x, D, z + CELL], [CELL, 0, 0], [0, 0, -CELL], 0.5, scaled(PALE, 0.9), PLASTER);
  const front = (o: V3, e: V3, nx: number, nz: number) => {
    const at = (y: number, k: number): V3 => [o[0] + nx * k, y, o[2] + nz * k];
    bake.face(at(WALL_HEIGHT, 0), e, [0, D + 0.3 - WALL_HEIGHT, 0], 0.5, region.wall, BLOCK);
    bake.face(at(D + 0.3, out), e, [0, -0.3, 0], 0.5, region.accent, PLASTER);
    bake.face(at(D, out), e, [-nx * out, 0, -nz * out], 1, scaled(region.accent, 0.6), PLASTER);
    bake.face([o[0], D + 0.3, o[2]], e, [nx * out, 0, nz * out], 1, region.accent, PLASTER);
    bake.face(at(WALL_HEIGHT, 0.14), e, [0, -0.38, 0], 1, PALE, PLASTER);
  };
  if (!same(cx, cz + 1)) front([x, 0, z + CELL], [CELL, 0, 0], 0, 1);
  if (!same(cx, cz - 1)) front([x + CELL, 0, z], [-CELL, 0, 0], 0, -1);
  if (!same(cx + 1, cz)) front([x + CELL, 0, z + CELL], [0, 0, -CELL], 1, 0);
  if (!same(cx - 1, cz)) front([x, 0, z], [0, 0, CELL], -1, 0);
}

/** Things past the walls that nobody can reach: a landmark for each side and hills all around. */
function scenery(bake: Baker, map: GameMap): void {
  const w = map.width * CELL, d = map.depth * CELL;
  const put = (g: THREE.BufferGeometry, x: number, y: number, z: number, c: RGB, layer = PLASTER) => bake.shape(g.translate(x, y, z), c, layer);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2, far = 62 + ((i * 37) % 23), tall = 9 + ((i * 53) % 17), wide = 13 + ((i * 29) % 9);
    const haze = 0.55 + ((i * 17) % 10) / 45;
    put(new THREE.CylinderGeometry(wide * 0.45, wide, tall, 7, 1), w / 2 + Math.cos(a) * far, tall / 2 - 1, d / 2 + Math.sin(a) * far, [0.86 * haze, 0.66 * haze, 0.55 * haze], BLOCK);
  }
  if (!map.attackSpawns.length) return;
  // West: the observatory dome, over A.
  put(new THREE.CylinderGeometry(7.5, 7.5, 9, 28, 1), -7, 4.5, 14, WEST.wall, BLOCK);
  put(new THREE.CylinderGeometry(7.9, 7.9, 0.7, 28, 1), -7, 9.2, 14, WEST.accent);
  put(new THREE.SphereGeometry(7.4, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), -7, 9.5, 14, PALE);
  put(new THREE.BoxGeometry(6, 7.4, 1.6), -4.4, 12.6, 14, [0.12, 0.17, 0.19]);
  // East: the signal tower, over B.
  put(new THREE.CylinderGeometry(2.1, 3.1, 24, 10, 1), w + 6, 12, 18, EAST.wall, BLOCK);
  put(new THREE.CylinderGeometry(3.6, 2.6, 1.6, 10, 1), w + 6, 24.6, 18, PALE);
  put(new THREE.CylinderGeometry(1.7, 1.7, 2.6, 10, 1), w + 6, 26.6, 18, EAST.accent, METAL);
  put(new THREE.ConeGeometry(2.6, 3, 10, 1), w + 6, 29.4, 18, BRONZE, METAL);
  // North: a great ring that frames the eclipse from the attackers' side.
  put(new THREE.TorusGeometry(8, 0.55, 8, 40), w / 2, 12, -14, BRONZE, METAL);
  put(new THREE.BoxGeometry(5, 5, 3), w / 2, 2.4, -14, PALE, BLOCK);
}

function hemisphere(n: number): V3[] {
  return Array.from({ length: n }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996;
    return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)] as const;
  });
}

// --- material -------------------------------------------------------------------------------------

let shared: THREE.ShaderMaterial | null = null;
/** Baked light times a neutral detail texture, plus a little haze. Every surface shares it. */
function surface(): THREE.ShaderMaterial {
  if (shared) return shared;
  const S = 512, sources = [floorTex, wallTex, plasterTex, woodTex, metalTex];
  const data = new Uint8Array(S * S * sources.length).fill(128); // plain until the pictures decode
  const tex = new THREE.DataArrayTexture(data, S, S, sources.length);
  tex.format = THREE.RedFormat; tex.unpackAlignment = 1;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
  void Promise.all(sources.map(async (src, layer) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, S, S).data;
    for (let i = 0; i < S * S; i++) data[layer * S * S + i] = px[i * 4];
  })).then(() => { tex.needsUpdate = true; }, () => { /* plain surfaces still play fine */ });

  shared = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { detail: { value: tex } },
    vertexShader: `
      in vec3 color; in vec3 uvw; out vec3 vLight; out vec3 vUvw; out float vFar;
      void main(){ vLight=color*2.; vUvw=uvw; vec4 p=modelViewMatrix*vec4(position,1.); vFar=-p.z; gl_Position=projectionMatrix*p; }`,
    fragmentShader: `
      precision highp sampler2DArray;
      uniform sampler2DArray detail; in vec3 vLight; in vec3 vUvw; in float vFar; out vec4 outColor;
      void main(){
        float t=texture(detail,vec3(vUvw.xy,floor(vUvw.z+.5))).r*2.;
        vec3 c=vLight*pow(t,1.5);
        c=mix(c,vec3(.80,.66,.54),1.-exp(-max(vFar-12.,0.)*.0045));
        outColor=vec4(c,1.);
        outColor=linearToOutputTexel(outColor);
      }`,
  });
  return shared;
}

/** Painted letters on the sites, signs on the walls, the sundial in the middle, and the prep fences. */
export function buildMarkings(map: GameMap): { letters: THREE.Group; fences: THREE.Mesh } {
  const letters = new THREE.Group();
  const paint = (w: number, h: number, metres: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Mesh => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d')!);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(metres, (metres * h) / w), new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.85, depthWrite: false }));
    letters.add(m);
    return m;
  };
  const write = (g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number) => {
    g.font = `600 ${size}px Saira, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, x, y);
  };
  for (const s of ['A', 'B']) {
    const cells = [...map.cells].flatMap((c, i) => (c === s ? [i] : []));
    if (!cells.length) continue;
    const m = paint(256, 256, 4.4, (g) => {
      g.strokeStyle = g.fillStyle = '#fff6e6'; g.lineWidth = 9;
      g.beginPath(); g.arc(128, 128, 118, 0, 7); g.stroke(); write(g, s, 128, 138, 190);
    });
    const mean = (f: (i: number) => number) => (cells.reduce((a, i) => a + f(i), 0) / cells.length + 0.5) * CELL;
    m.rotation.x = -Math.PI / 2;
    m.position.set(mean((i) => i % map.width), 0.015, mean((i) => Math.floor(i / map.width)));
  }
  const pillar = map.cells.indexOf('o');
  if (pillar >= 0) {
    const dial = paint(512, 512, 11.6, (g) => {
      g.translate(256, 256); g.strokeStyle = '#6d4a26'; g.lineWidth = 7;
      for (const r of [248, 176]) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
      for (let i = 0; i < 24; i++) { g.save(); g.rotate((i / 24) * Math.PI * 2); g.lineWidth = i % 2 ? 4 : 10; g.beginPath(); g.moveTo(0, i % 2 ? 214 : 184); g.lineTo(0, 240); g.stroke(); g.restore(); }
    });
    dial.rotation.x = -Math.PI / 2;
    dial.position.set((pillar % map.width) * CELL + CELL, 0.014, Math.floor(pillar / map.width) * CELL + CELL);
    // Signs: position on a south-facing wall, and what it says.
    const signs: [number, number, string][] = [[36, 44.13, '←  A      B  →']];
    for (const [x, z, label] of signs) {
      const m = paint(512, 128, 3.4, (g) => { g.fillStyle = '#14282e'; write(g, label, 256, 70, 92); });
      m.position.set(x, 4.16, z);
    }
  }

  const pos: number[] = [], zone = (cx: number, cz: number) => /[tc]/i.test(map.cells[cz * map.width + cx] ?? '#');
  const wall = (x0: number, z0: number, x1: number, z1: number) => {
    const h = 2.6;
    pos.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, 0, z0, x1, h, z1, x0, h, z0);
  };
  for (let cz = 1; cz < map.depth - 1; cz++) for (let cx = 1; cx < map.width - 1; cx++) {
    if (!zone(cx, cz)) continue;
    const x = cx * CELL, z = cz * CELL, open = (a: number, b: number) => !zone(a, b) && cellHeight(map, a, b) < WALL_HEIGHT;
    if (open(cx - 1, cz)) wall(x, z, x, z + CELL);
    if (open(cx + 1, cz)) wall(x + CELL, z, x + CELL, z + CELL);
    if (open(cx, cz - 1)) wall(x, z, x + CELL, z);
    if (open(cx, cz + 1)) wall(x, z + CELL, x + CELL, z + CELL);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const fences = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ff8a5c', transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false }));
  return { letters, fences };
}

/** Sky gradient with the eclipse that gives the game its name. */
export function buildSky(): THREE.Mesh {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { sun: { value: SUN } },
    vertexShader: 'varying vec3 d; void main(){ d=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }',
    fragmentShader: `
      uniform vec3 sun; varying vec3 d;
      void main(){
        vec3 v=normalize(d); float h=max(v.y,0.);
        vec3 c=mix(vec3(.93,.70,.52),vec3(.42,.60,.62),smoothstep(0.,.32,h));
        c=mix(c,vec3(.10,.26,.32),smoothstep(.2,.95,h));
        float a=acos(clamp(dot(v,sun),-1.,1.));
        vec3 s=normalize(cross(sun,vec3(0.,1.,0.))), u=cross(s,sun);
        float t=atan(dot(v,u),dot(v,s));
        float R=.085, o=max(a-R,0.);
        float ray=.75+.25*sin(t*5.+1.)*sin(t*3.)+.12*sin(t*17.);
        c+=vec3(1.,.72,.42)*(exp(-o*26./ray)*.95+exp(-o*5.)*.28);
        c=mix(c,vec3(1.,.96,.86),smoothstep(.007,.0,abs(a-R)));
        c=mix(c,vec3(.07,.13,.16),smoothstep(R,R-.003,a));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), m);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}
