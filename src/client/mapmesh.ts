// Builds the visible map from the grid and bakes sun, shadow and ambient occlusion into vertex
// colours once at load. At run time the whole map is one unlit draw call.
import * as THREE from 'three';
import { CELL, cellHeight, raycastMap } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';

export const SUN = new THREE.Vector3(-0.42, 0.33, -0.82).normalize();
const SUN_LIGHT = [1.05, 0.8, 0.56], SKY_LIGHT = [0.5, 0.6, 0.66], BOUNCE = [0.17, 0.13, 0.1];

type RGB = readonly [number, number, number];
const FLOOR: RGB = [0.8, 0.76, 0.69], WALL: RGB = [0.86, 0.83, 0.77], CRATE: RGB = [0.88, 0.5, 0.36], LOW: RGB = [0.36, 0.6, 0.6], SITE: RGB = [0.9, 0.62, 0.42];
const colourOf = (h: number): RGB => (h === 0 ? FLOOR : h >= 4 ? WALL : h >= 1 ? CRATE : LOW);

export function buildMapMesh(map: GameMap): THREE.Mesh {
  const pos: number[] = [], col: number[] = [], uv: number[] = [], index: number[] = [];
  const rays = hemisphere(8);

  const light = (x: number, y: number, z: number, n: THREE.Vector3, albedo: RGB) => {
    const facing = Math.max(0, n.dot(SUN));
    let sun = 0;
    if (facing > 0) {
      for (let i = 0; i < 4; i++) {
        const jx = (i & 1 ? 1 : -1) * 0.025, jy = (i & 2 ? 1 : -1) * 0.025;
        const d = new THREE.Vector3(SUN.x + jx, SUN.y + jy, SUN.z - jx).normalize();
        if (!raycastMap(map, x, y, z, d.x, d.y, d.z, 60)) sun += 0.25;
      }
    }
    let open = 0;
    const t = Math.abs(n.y) > 0.5 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const b = new THREE.Vector3().crossVectors(n, t);
    for (const [u, v, w] of rays) {
      const dx = t.x * u + b.x * v + n.x * w, dy = t.y * u + b.y * v + n.y * w, dz = t.z * u + b.z * v + n.z * w;
      const hit = raycastMap(map, x, y, z, dx, dy, dz, 5);
      open += hit ? hit.t / 5 : 1;
    }
    open = 0.3 + 0.7 * (open / rays.length);
    for (let c = 0; c < 3; c++) col.push(albedo[c] * (SUN_LIGHT[c] * facing * sun + SKY_LIGHT[c] * open + BOUNCE[c]));
  };

  /** A subdivided rectangle: origin plus two edge vectors. */
  const face = (o: number[], e1: number[], e2: number[], normal: number[], size: number, albedo: RGB) => {
    const n = new THREE.Vector3(...(normal as [number, number, number]));
    const l1 = Math.hypot(...e1), l2 = Math.hypot(...e2);
    const a = Math.max(1, Math.round(l1 / size)), b = Math.max(1, Math.round(l2 / size)), base = pos.length / 3;
    for (let j = 0; j <= b; j++) for (let i = 0; i <= a; i++) {
      const p = [0, 1, 2].map((k) => o[k] + (e1[k] * i) / a + (e2[k] * j) / b);
      pos.push(...p);
      uv.push(normal[1] ? p[0] / CELL : (p[0] + p[2]) / CELL, normal[1] ? p[2] / CELL : p[1] / CELL);
      // Sample a little inside the face, so corners do not start their rays inside a neighbour.
      const s = 0.03, u = Math.min(1 - s, Math.max(s, i / a)), v = Math.min(1 - s, Math.max(s, j / b));
      const q = [0, 1, 2].map((k) => o[k] + e1[k] * u + e2[k] * v + normal[k] * 0.02);
      light(q[0], q[1], q[2], n, albedo);
    }
    for (let j = 0; j < b; j++) for (let i = 0; i < a; i++) {
      const k = base + j * (a + 1) + i;
      index.push(k, k + a + 1, k + 1, k + 1, k + a + 1, k + a + 2);
    }
  };

  for (let cz = 0; cz < map.depth; cz++) for (let cx = 0; cx < map.width; cx++) {
    const h = cellHeight(map, cx, cz), x = cx * CELL, z = cz * CELL, c = colourOf(h);
    face([x, h, z], [CELL, 0, 0], [0, 0, CELL], [0, 1, 0], h === 0 ? 0.25 : 0.5, /[AB]/.test(map.cells[cz * map.width + cx]) ? SITE : c);
    if (h === 0) continue;
    const side = (dx: number, dz: number, o: number[], e1: number[]) => {
      const low = cx + dx < 0 || cz + dz < 0 || cx + dx >= map.width || cz + dz >= map.depth ? h : cellHeight(map, cx + dx, cz + dz);
      if (low < h) face([o[0], h, o[1]], e1, [0, low - h, 0], [dx, 0, dz], 0.5, c);
    };
    side(0, 1, [x, z + CELL], [CELL, 0, 0]);
    side(0, -1, [x + CELL, z], [-CELL, 0, 0]);
    side(1, 0, [x + CELL, z + CELL], [0, 0, -CELL]);
    side(-1, 0, [x, z], [0, 0, CELL]);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, map: gridTexture() }));
  mesh.matrixAutoUpdate = false;
  return mesh;
}

function hemisphere(n: number): [number, number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996;
    return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)];
  });
}

/** One tile covers a 2 m cell: a joint around the edge, a faint 1 m line, a little grain. */
function gridTexture(): THREE.Texture {
  const s = 256, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f6f6f6';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,.035)' : 'rgba(255,255,255,.3)';
    g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 3, 1 + Math.random() * 2);
  }
  g.fillStyle = 'rgba(0,0,0,.07)';
  g.fillRect(s / 2 - 1, 0, 2, s); g.fillRect(0, s / 2 - 1, s, 2);
  g.fillStyle = 'rgba(0,0,0,.26)';
  g.fillRect(0, 0, s, 2); g.fillRect(0, s - 2, s, 2); g.fillRect(0, 0, 2, s); g.fillRect(s - 2, 0, 2, s);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Big painted letters on the bomb sites, and the fences that stand during prep. */
export function buildMarkings(map: GameMap): { letters: THREE.Group; fences: THREE.Mesh } {
  const letters = new THREE.Group();
  for (const s of ['A', 'B']) {
    const cells = [...map.cells].flatMap((c, i) => (c === s ? [i] : []));
    if (!cells.length) continue;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.font = '600 120px Saira, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff6e6';
    g.fillText(s, 64, 70);
    const paint = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.85, depthWrite: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6).rotateX(-Math.PI / 2), paint);
    const mean = (f: (i: number) => number) => (cells.reduce((a, i) => a + f(i), 0) / cells.length + 0.5) * CELL;
    m.position.set(mean((i) => i % map.width), 0.02, mean((i) => Math.floor(i / map.width)));
    letters.add(m);
  }
  const pos: number[] = [], zone = (cx: number, cz: number) => /[tc]/i.test(map.cells[cz * map.width + cx] ?? '#');
  const wall = (x0: number, z0: number, x1: number, z1: number) => {
    const h = 2.6;
    pos.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, 0, z0, x1, h, z1, x0, h, z0);
  };
  for (let cz = 1; cz < map.depth - 1; cz++) for (let cx = 1; cx < map.width - 1; cx++) {
    if (!zone(cx, cz)) continue;
    const x = cx * CELL, z = cz * CELL, open = (a: number, b: number) => !zone(a, b) && cellHeight(map, a, b) < 4;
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
