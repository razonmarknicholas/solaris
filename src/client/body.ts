// One person seen from outside. The pose is a set of joints; bones are only drawn between them.
// Alive, the joints come from the walk cycle and inverse kinematics. Dead, the same joints fall as a rag doll.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BODY, WEAPONS } from '../sim/rules.ts';
import { GLOW, TEAM_COLOURS } from './palette.ts';
import { gunGeometry, gunHolds } from './viewmodel.ts';

const INK = '#1d3036', CLOTH = '#3a535a', BONE = '#eadfca', BOOT = '#15242a', GLOVE = '#26393f';

const HIP = 0.78, THIGH = 0.4, SHIN = 0.36, ANKLE = 0.07, UPPER = 0.25, FORE = 0.24;

/** Bones, in the order of the skeleton. */
const PELVIS = 0, CHEST = 1, HEAD = 2, TAIL = 3, UPPER_ARM = 4, FOREARM = 6, THIGH_BONE = 8, SHIN_BONE = 10, FOOT = 12, BONES = 14;

// --- modelling ------------------------------------------------------------------------------------

/** Low graphics get rounder things with fewer sides. The outline is the same to within a centimetre. */
let coarse = false;
export function useCoarseBodies(on: boolean): boolean { const changed = coarse !== on; coarse = on; return changed; }

type Ring = readonly [y: number, rx: number, rz: number, z?: number, x?: number];
/** Skin a stack of rounded-square rings, closed at both ends. This is what makes shapes look sculpted and not assembled. */
function loft(rings: readonly Ring[], color: string, power = 2.6, full = 14): THREE.BufferGeometry {
  const sides = coarse ? Math.max(6, Math.round(full * 0.3) * 2) : full;
  const pos: number[] = [], index: number[] = [];
  const all: Ring[] = [[rings[0][0], 0.001, 0.001, rings[0][3], rings[0][4]], ...rings, [rings[rings.length - 1][0], 0.001, 0.001, rings[rings.length - 1][3], rings[rings.length - 1][4]]];
  for (const [y, rx, rz, z = 0, x = 0] of all) for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = 2 / power;
    pos.push(x + Math.sign(c) * Math.abs(c) ** k * rx, y, z + Math.sign(s) * Math.abs(s) ** k * rz);
  }
  for (let r = 0; r < all.length - 1; r++) for (let i = 0; i < sides; i++) {
    const a = r * sides + i, b = r * sides + ((i + 1) % sides);
    index.push(a, a + sides, b, b, a + sides, b + sides);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(all[0][0] < all[all.length - 1][0] ? index : index.reverse());
  g.computeVertexNormals();
  return colour(g, color);
}
function colour(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = out.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  out.deleteAttribute('uv');
  return out;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: string) =>
  loft([[-h / 2, w / 2 - 0.008, d / 2 - 0.008], [-h / 2 + 0.01, w / 2, d / 2], [h / 2 - 0.01, w / 2, d / 2], [h / 2, w / 2 - 0.008, d / 2 - 0.008]], c, 7, 8).translate(x, y, z);
const ball = (rx: number, ry: number, rz: number, x: number, y: number, z: number, c: string) => colour(new THREE.SphereGeometry(1, coarse ? 8 : 14, coarse ? 5 : 9).scale(rx, ry, rz).translate(x, y, z), c);
/** A band of a sphere facing forward: visors and brow plates. */
const band = (r: number, from: number, to: number, wide: number, c: string, sx = 1, sy = 1, sz = 1) =>
  colour(new THREE.SphereGeometry(r, coarse ? 10 : 20, coarse ? 2 : 4, Math.PI * 1.5 - wide, wide * 2, from, to - from).scale(sx, sy, sz), c);
const mirror = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const m = g.clone().scale(-1, 1, 1), p = m.attributes.position;
  for (const name of ['position', 'normal', 'color']) { // swap two corners so faces still point outward
    const a = m.attributes[name].array;
    for (let t = 0; t < p.count; t += 3) for (let k = 0; k < 3; k++) { const i = (t + 1) * 3 + k, j = (t + 2) * 3 + k, v = a[i]; a[i] = a[j]; a[j] = v; }
  }
  return m;
};

/** Parts per bone. Trunk bones have y up and face -z; limb bones run along +y from the upper joint, with -z to the front. */
function parts(team: string, agent: number): THREE.BufferGeometry[][] {
  const glow = GLOW[agent], b: THREE.BufferGeometry[][] = Array.from({ length: BONES }, () => []);
  const heavy = agent === 2, r = BODY.headRadius;

  b[PELVIS].push(
    loft([[-0.1, 0.11, 0.1], [-0.05, 0.16, 0.125], [0.05, 0.165, 0.13], [0.12, 0.145, 0.115]], CLOTH),
    loft([[0.055, 0.172, 0.137], [0.1, 0.17, 0.135]], INK, 3), box(0.06, 0.05, 0.02, 0, 0.078, -0.138, glow),
    box(0.07, 0.09, 0.05, 0.15, 0.03, -0.06, INK), box(0.07, 0.09, 0.05, -0.15, 0.03, -0.06, INK),
  );
  // Chest origin is the base of the neck, 0.47 above the hip.
  b[CHEST].push(
    loft([[-0.4, 0.14, 0.108], [-0.3, 0.158, 0.118], [-0.16, 0.2, 0.135, -0.004], [-0.06, 0.205, 0.128], [-0.005, 0.13, 0.095], [0.02, 0.07, 0.07]], team, 2.7, 18),
    loft([[-0.33, 0.13, 0.03], [-0.3, 0.145, 0.045], [-0.14, 0.155, 0.05], [-0.075, 0.12, 0.035]], BONE, 3.4).translate(0, 0, -0.108), // chest plate
    loft([[-0.36, 0.12, 0.04], [-0.3, 0.14, 0.06], [-0.12, 0.14, 0.065], [-0.07, 0.11, 0.04]], INK, 3.6).translate(0, 0, 0.13), // pack
    box(0.05, 0.05, 0.02, 0.075, -0.15, -0.156, glow),
    loft([[-0.02, 0.1, 0.1], [0.03, 0.105, 0.105], [0.06, 0.085, 0.085]], INK, 2.2), // collar
  );
  const pad = heavy ? 1.35 : 1;
  for (const s of [1, -1]) b[CHEST].push(ball(0.075 * pad, 0.07 * pad, 0.085 * pad, 0.205 * s, -0.055, 0, agent === 3 && s < 0 ? CLOTH : BONE), box(0.034, 0.24, 0.02, 0.105 * s, -0.12, -0.137, INK));

  b[HEAD].push(
    loft([[-0.17, 0.09, 0.1, -0.02], [-0.12, 0.135, 0.15, -0.015], [-0.03, 0.17, 0.185], [0.06, 0.178, 0.192, 0.004], [0.13, 0.155, 0.168, 0.008], [0.18, 0.095, 0.105, 0.01], [0.2, 0.03, 0.035, 0.01]], team, 2.25, 20),
    band(1, 1.28, 1.72, 1.05, INK, 0.184, 0.21, 0.204), band(1, 1.4, 1.58, 0.92, glow, 0.187, 0.21, 0.208), // visor and its light
    loft([[-0.185, 0.055, 0.05], [-0.14, 0.085, 0.06], [-0.07, 0.09, 0.055]], BONE, 3).translate(0, 0, -0.125), // jaw guard
    ball(0.03, 0.05, 0.05, 0.172, -0.02, 0.01, INK), ball(0.03, 0.05, 0.05, -0.172, -0.02, 0.01, INK), // ear pieces
  );
  // Silhouettes. Everything here is thin or tight to the helmet, so it never promises a bigger target.
  if (agent === 0) {
    for (const s of [1, -1]) b[HEAD].push(loft([[0, 0.012, 0.05], [0.13, 0.009, 0.03], [0.24, 0.004, 0.008]], BONE, 3).rotateX(1.05).translate(0.12 * s, 0.09, 0.09));
    b[HEAD].push(loft([[-0.02, 0.014, 0.15], [0.02, 0.01, 0.12]], glow, 3).translate(0, 0.2, 0.0));
    b[TAIL].push(loft([[-0.02, 0.05, 0.02], [0.16, 0.055, 0.014], [0.34, 0.03, 0.006]], glow, 3)); // scarf
  } else if (agent === 1) {
    b[HEAD].push(colour(new THREE.TorusGeometry(r * 1.05, 0.013, 6, 36), glow).translate(0, 0.03, 0.13));
    b[HEAD].push(loft([[-0.16, 0.14, 0.1, 0.05], [0, 0.192, 0.15, 0.06], [0.12, 0.178, 0.14, 0.05], [0.2, 0.09, 0.09, 0.04]], INK, 2.3, 18)); // hood
    b[TAIL].push(loft([[-0.02, 0.15, 0.03], [0.2, 0.18, 0.022], [0.42, 0.2, 0.014], [0.56, 0.2, 0.008]], INK, 4), loft([[0.52, 0.202, 0.012], [0.565, 0.204, 0.01]], glow, 4)); // long coat
  } else if (agent === 2) {
    b[HEAD].push(loft([[0.17, 0.05, 0.05], [0.205, 0.055, 0.055], [0.22, 0.04, 0.04]], INK, 2.4), ball(0.032, 0.03, 0.032, 0, 0.232, 0, glow), band(1, 0.95, 1.25, 1.2, BONE, 0.19, 0.212, 0.21));
    b[CHEST].push(box(0.2, 0.26, 0.09, 0, -0.18, 0.215, BONE), colour(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 18).rotateX(Math.PI / 2).translate(0, -0.15, 0.265), glow));
    b[TAIL].push(loft([[-0.02, 0.12, 0.02], [0.14, 0.13, 0.014], [0.2, 0.12, 0.008]], CLOTH, 4));
  } else {
    b[HEAD].push(colour(new THREE.CylinderGeometry(0.005, 0.009, 0.3, 6).rotateX(0.3), INK).translate(0.165, 0.13, 0.07), ball(0.015, 0.015, 0.015, 0.165, 0.275, 0.115, glow), box(0.05, 0.06, 0.05, 0.165, 0.02, 0.04, BONE));
    b[CHEST].push(box(0.045, 0.52, 0.045, 0, 0, 0, INK).rotateZ(0.75).translate(0.02, -0.2, 0.205), ball(0.03, 0.03, 0.03, -0.165, -0.02, 0.205, glow)); // spear case
    b[TAIL].push(loft([[-0.02, 0.06, 0.016], [0.24, 0.07, 0.01], [0.3, 0.02, 0.005]], team, 4).translate(0.07, 0, 0));
  }

  const upper = loft([[-0.03, 0.045, 0.05], [0.02, 0.064, 0.066], [0.14, 0.056, 0.058], [UPPER + 0.02, 0.043, 0.046]], team, 2.2, 12);
  const fore = mergeGeometries([
    loft([[-0.03, 0.043, 0.045], [0.06, 0.052, 0.052], [0.17, 0.042, 0.042], [0.2, 0.038, 0.038]], CLOTH, 2.3, 12), loft([[0.05, 0.057, 0.057], [0.15, 0.05, 0.05]], BONE, 3, 12),
    ball(0.036, 0.055, 0.045, 0, FORE + 0.005, 0, GLOVE), ball(0.014, 0.034, 0.016, 0.03, FORE - 0.005, -0.03, GLOVE),
  ])!;
  const thigh = loft([[-0.06, 0.07, 0.08], [0.02, 0.092, 0.1], [0.18, 0.08, 0.088], [THIGH, 0.06, 0.066]], CLOTH, 2.3, 14);
  const shin = mergeGeometries([
    loft([[-0.04, 0.052, 0.056], [0.06, 0.062, 0.07, 0.01], [0.2, 0.053, 0.058, 0.006], [SHIN, 0.046, 0.05]], CLOTH, 2.3, 12),
    loft([[-0.055, 0.035, 0.02], [0, 0.056, 0.035], [0.055, 0.036, 0.022]], BONE, 3, 12).translate(0, 0, -0.05), // knee
    loft([[0.18, 0.062, 0.066], [SHIN + 0.02, 0.056, 0.062]], BOOT, 2.6, 12),
  ])!;
  const foot = mergeGeometries([loft([[-ANKLE, 0.052, 0.125, -0.045], [-ANKLE + 0.03, 0.054, 0.127, -0.045], [-0.005, 0.047, 0.08, -0.015], [0.03, 0.045, 0.052]], BOOT, 3, 14), loft([[-ANKLE, 0.056, 0.13, -0.046], [-ANKLE + 0.018, 0.056, 0.13, -0.046]], BONE, 3, 14)])!;
  b[UPPER_ARM].push(mirror(upper)); b[UPPER_ARM + 1].push(upper);
  b[FOREARM].push(mirror(fore)); b[FOREARM + 1].push(fore);
  b[THIGH_BONE].push(mirror(thigh)); b[THIGH_BONE + 1].push(thigh);
  b[SHIN_BONE].push(mirror(shin)); b[SHIN_BONE + 1].push(shin);
  b[FOOT].push(mirror(foot)); b[FOOT + 1].push(foot);
  if (heavy) b[UPPER_ARM].push(loft([[0.02, 0.075, 0.08], [0.12, 0.07, 0.074]], BONE, 3, 12)), b[UPPER_ARM + 1].push(loft([[0.02, 0.075, 0.08], [0.12, 0.07, 0.074]], BONE, 3, 12));
  return b;
}

/** Built once per team and agent and kept, so matches and joins never add geometry. */
const suits = new Map<string, THREE.BufferGeometry>();
function suit(team: number, agent: number): THREE.BufferGeometry {
  const key = `${team}.${agent}.${coarse}`;
  let g = suits.get(key);
  if (g) return g;
  const all = parts(TEAM_COLOURS[team], agent).flatMap((list, bone) => list.map((p) => {
    const n = p.attributes.position.count, idx = new Uint16Array(n * 4), w = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { idx[i * 4] = bone; w[i * 4] = 1; }
    p.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4)); p.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
    return p;
  }));
  suits.set(key, (g = mergeGeometries(all)!));
  return g;
}
const gunShapes = WEAPONS.map((_, i) => gunGeometry(i)), holds = WEAPONS.map((_, i) => gunHolds(i));

// --- posing ---------------------------------------------------------------------------------------

/** Joints: 0 hips, 1 neck, 2 head, then left and right of shoulder, elbow, hand, hip, knee, ankle. */
const J = { hips: 0, neck: 1, head: 2, shoulder: 3, elbow: 5, hand: 7, hip: 9, knee: 11, ankle: 13 } as const, JOINTS = 15;
const STICKS: [number, number][] = [[0, 1], [1, 2], [0, 2], [3, 4], [1, 3], [1, 4], [0, 3], [0, 4], [3, 5], [4, 6], [5, 7], [6, 8], [9, 10], [0, 9], [0, 10], [1, 9], [1, 10], [9, 11], [10, 12], [11, 13], [12, 14]];

export interface Look { x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vz: number; crouch: number; grounded: boolean; alive: boolean; using: boolean; weapon: number }

class Spring {
  value = 0; velocity = 0;
  private k: number; private c: number;
  constructor(k: number, c: number) { this.k = k; this.c = c; }
  step(dt: number, target = 0): number {
    for (let left = Math.min(dt, 0.1); left > 0; left -= 0.008) { const h = Math.min(left, 0.008); this.velocity += ((target - this.value) * this.k - this.velocity * this.c) * h; this.value += this.velocity * h; }
    return this.value;
  }
}
const v = () => new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), t1 = v(), t2 = v(), t3 = v(), t4 = v(), fwd = v(), side = v(), aim = v(), aimUp = v(), aimSide = v(), pole = v(), basis = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1), q1 = new THREE.Quaternion();
const curve = (t: number, a: number, b: number, c: number, d: number) => (t <= a || t >= d ? 0 : t < b ? smooth((t - a) / (b - a)) : t > c ? smooth((d - t) / (d - c)) : 1);
const smooth = (k: number) => k * k * (3 - 2 * k);

export class Body {
  readonly group = new THREE.Group();
  readonly mesh: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private gun: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private bones: THREE.Bone[];
  private joints = Array.from({ length: JOINTS }, v);
  private old = Array.from({ length: JOINTS }, v);
  private lengths: number[] = [];
  private facing = new THREE.Vector3(0, 0, -1);
  private legYaw: number | null = null; private stride = 0; private pace = 0;
  private leanX = new Spring(120, 15); private leanZ = new Spring(120, 15); private kick = new Spring(300, 20); private flinch = new Spring(180, 14); private coat = new Spring(60, 7); private coatSide = new Spring(60, 7);
  private drop = 0; private kneel = 0; private lastVx = 0; private lastVz = 0;
  private reload = 0; private reloadFor = 1;
  dead = 0; flash = 0;
  /** Comet's cloth hangs from the neck, everyone else's from the belt. */
  private scarf: boolean;
  private impulse = new THREE.Vector3();

  constructor(team: number, agent: number) {
    this.scarf = agent === 0;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0 });
    this.bones = Array.from({ length: BONES }, () => new THREE.Bone());
    this.mesh = new THREE.SkinnedMesh(suit(team, agent), mat);
    this.mesh.add(...this.bones);
    this.mesh.bind(new THREE.Skeleton(this.bones, this.bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
    this.mesh.boundingSphere = new THREE.Sphere(v(), 1.6);
    this.gun = new THREE.Mesh(gunShapes[1], mat);
    for (const o of [this.mesh, this.gun, ...this.bones]) o.matrixAutoUpdate = false;
    this.group.add(this.mesh, this.gun);
  }
  dispose(): void { this.mesh.material.dispose(); this.mesh.skeleton.dispose(); }

  fire(weapon: number): void { this.kick.velocity += [2.2, 2, 1.6, 4.5, 4.5][weapon]; }
  startReload(seconds: number): void { this.reload = this.reloadFor = seconds; }
  hit(dx: number, dz: number, killed: boolean): void { this.flash = 1; this.flinch.velocity += 2.4; if (killed) this.impulse.set(dx, 0.15, dz).multiplyScalar(3.4); }

  /** `ground` is the floor under a point, for the fall. */
  update(p: Look, dt: number, ground: (x: number, z: number) => number): void {
    this.flash = Math.max(0, this.flash - dt * 9);
    this.mesh.material.emissiveIntensity = this.flash * 0.45;
    if (p.alive) { if (this.dead > 0) this.legYaw = null; this.dead = 0; this.pose(p, dt); }
    else {
      if (this.dead === 0) this.collapse(p, dt || 1 / 60);
      this.dead += dt;
      if (this.dead < 2.4 && dt > 0) this.fall(dt, ground);
      this.gun.visible = false; // the dead leave theirs on the ground
    }
    const shrink = Math.max(0, 1 - Math.max(0, this.dead - 2.4) / 0.45);
    this.mesh.visible = shrink > 0;
    this.skin(shrink);
  }

  private pose(p: Look, dt: number): void {
    const j = this.joints, sin = Math.sin(p.yaw), cos = Math.cos(p.yaw), speed = Math.hypot(p.vx, p.vz), run = Math.min(1, speed / 4.6);
    fwd.set(-sin, 0, -cos); side.set(cos, 0, -sin);
    this.facing.copy(fwd);
    this.pace += (run - this.pace) * Math.min(1, dt * 10);
    this.stride += speed * dt * (3.1 - run * 0.7);
    this.kneel += ((p.using ? 1 : 0) - this.kneel) * Math.min(1, dt * 7);

    // Legs point where the body travels, up to a limit, and catch up slowly when turning on the spot.
    const along = p.vx * fwd.x + p.vz * fwd.z, across = p.vx * side.x + p.vz * side.z, back = along < -0.3 ? -1 : 1;
    const want = p.yaw + (speed > 0.6 ? Math.max(-0.8, Math.min(0.8, -Math.atan2(across * back, Math.abs(along)))) : 0);
    this.legYaw ??= p.yaw;
    const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
    this.legYaw += wrap(want - this.legYaw) * Math.min(1, dt * (speed > 0.6 ? 11 : 6));
    const lx = -Math.sin(this.legYaw), lz = -Math.cos(this.legYaw), rx = Math.cos(this.legYaw), rz = -Math.sin(this.legYaw);

    // Weight: the trunk trails behind changes of speed and leans into a run.
    const ax = dt > 0 ? (p.vx - this.lastVx) / dt : 0, az = dt > 0 ? (p.vz - this.lastVz) / dt : 0;
    this.lastVx = p.vx; this.lastVz = p.vz;
    const lim = (n: number) => Math.max(-0.09, Math.min(0.09, n));
    const leanX = this.leanX.step(dt, p.vx * 0.012 + lim(ax * 0.004)), leanZ = this.leanZ.step(dt, p.vz * 0.012 + lim(az * 0.004));
    const kick = this.kick.step(dt), flinch = this.flinch.step(dt);

    const lower = (BODY.eyeStand - BODY.eyeCrouch) * p.crouch, bob = Math.abs(Math.sin(this.stride)) * 0.03 * this.pace;
    const air = p.grounded ? 0 : 1;
    this.drop += (air - this.drop) * Math.min(1, dt * 12);
    const headY = BODY.eyeStand + BODY.headAboveEye - lower;
    const bend = lower * 0.32 + this.kneel * 0.12;
    const hips = j[J.hips].set(p.x + leanX * 0.3 - fwd.x * bend * 0.8, p.y + HIP - 0.02 - lower * 0.86 - this.kneel * 0.2 + bob * 0.6 - this.pace * 0.02, p.z + leanZ * 0.3 - fwd.z * bend * 0.8);
    // The head is where the bullets look for it, whatever the rest of the body does.
    j[J.head].set(p.x, p.y + headY, p.z);
    const breath = Math.sin(performance.now() * 0.0021 + p.x) * 0.005;
    const neck = j[J.neck].set(p.x + leanX * 0.45, p.y + headY - 0.22 + breath, p.z + leanZ * 0.45).addScaledVector(fwd, -0.02 + this.kneel * 0.03 - flinch * 0.12);

    // Shoulders: turned a little, as someone holding a stock does.
    const long = p.weapon !== 1, twist = long ? 0.42 : 0.12;
    t1.copy(side).multiplyScalar(Math.cos(twist)).addScaledVector(fwd, -Math.sin(twist));
    j[J.shoulder].copy(neck).addScaledVector(t1, -0.195).y -= 0.06;
    j[J.shoulder + 1].copy(neck).addScaledVector(t1, 0.195).y -= 0.06;

    // The gun follows the aim; both hands follow the gun.
    const down = this.reload > 0 ? curve(1 - this.reload / this.reloadFor, 0, 0.12, 0.8, 1) : 0, pitch = p.pitch - down * 0.25 + kick * 0.35;
    aim.copy(fwd).multiplyScalar(Math.cos(pitch)).addScaledVector(UP, Math.sin(pitch));
    aimUp.copy(fwd).multiplyScalar(-Math.sin(pitch)).addScaledVector(UP, Math.cos(pitch));
    aimSide.crossVectors(aim, aimUp);
    const hold = holds[p.weapon], grip = t2.copy(neck).addScaledVector(aimSide, long ? 0.09 : 0.03).addScaledVector(aim, (long ? 0.25 : 0.4) - kick * 0.05).addScaledVector(aimUp, -0.06 - down * 0.06 - this.kneel * 0.1);
    grip.y += (Math.sin(this.stride * 2) * 0.008) * this.pace;
    basis.makeBasis(aimSide, aimUp, t3.copy(aim).negate());
    this.gun.matrix.copy(basis).setPosition(grip);
    this.gun.geometry = gunShapes[p.weapon];
    this.gun.visible = this.kneel < 0.5;
    const place = (o: THREE.Vector3, local: THREE.Vector3) => o.copy(grip).addScaledVector(aimSide, local.x).addScaledVector(aimUp, local.y).addScaledVector(aim, -local.z);
    place(j[J.hand + 1], hold.grip); place(j[J.hand], hold.support);
    if (this.reload > 0) {
      // Off hand: magazine, belt, magazine, then the slide.
      const t = 1 - this.reload / this.reloadFor;
      this.reload -= dt;
      place(t3, hold.mag); t4.copy(hips).addScaledVector(side, -0.2).addScaledVector(fwd, 0.1);
      const toMag = curve(t, 0.02, 0.12, 0.66, 0.76), toBelt = curve(t, 0.18, 0.34, 0.4, 0.56), toSlide = curve(t, 0.68, 0.78, 0.86, 0.97);
      j[J.hand].lerp(t3, toMag).lerp(t4, toBelt).lerp(place(t3, SLIDE), toSlide);
    }
    if (this.kneel > 0.01) for (const s of [0, 1]) { // both hands work on the flare
      const busy = Math.sin(performance.now() * 0.012 + s * 2) * 0.03;
      t3.copy(j[J.hips]).addScaledVector(fwd, 0.42 + busy).addScaledVector(side, s ? 0.09 : -0.09); t3.y = p.y + 0.42 + busy;
      j[J.hand + s].lerp(t3, this.kneel);
    }
    for (const s of [0, 1]) {
      pole.copy(UP).multiplyScalar(-1).addScaledVector(side, s ? 0.75 : -0.55).addScaledVector(fwd, -0.15);
      bend2(j[J.shoulder + s], j[J.hand + s], pole, UPPER, FORE, j[J.elbow + s]);
    }

    for (const s of [0, 1]) {
      const out = s ? 0.095 : -0.095, phase = this.stride + s * Math.PI, swing = Math.sin(phase), lift = Math.max(0, Math.cos(phase));
      const hip = j[J.hip + s].copy(hips); hip.x += rx * out; hip.z += rz * out; hip.y -= 0.03;
      const reach = swing * 0.3 * this.pace * back, stance = (1 - this.pace) * (s ? -0.07 : 0.09) + this.kneel * (s ? -0.2 : 0.16) + p.crouch * (s ? -0.14 : 0.1), wide = out * (1.15 + 0.25 * (1 - this.pace) + p.crouch * 0.3);
      const a = j[J.ankle + s].set(p.x + leanX * 0.1 + lx * (reach + stance) + rx * wide, p.y + ANKLE + lift * 0.15 * this.pace + this.drop * (s ? 0.22 : 0.1), p.z + leanZ * 0.1 + lz * (reach + stance) + rz * wide);
      pole.set(lx + rx * out * 2, 0.15, lz + rz * out * 2);
      bend2(hip, a, pole, THIGH, SHIN, j[J.knee + s]);
    }
  }

  // --- falling ---

  private collapse(p: Look, dt: number): void {
    // The impulse enters at the chest; the feet keep the speed they were running at.
    this.joints.forEach((q, i) => {
      const k = i <= 8 ? (i === J.hips ? 0.5 : 1) : 0.15;
      this.old[i].copy(q); this.old[i].x -= (p.vx * 0.8 + this.impulse.x * k) * dt; this.old[i].y -= this.impulse.y * k * dt * 3; this.old[i].z -= (p.vz * 0.8 + this.impulse.z * k) * dt;
    });
    this.lengths = STICKS.map(([a, b]) => this.joints[a].distanceTo(this.joints[b]));
    this.impulse.set(0, 0, 0);
    this.lastStep = dt;
  }
  private lastStep = 1 / 60;
  private fall(dt: number, ground: (x: number, z: number) => number): void {
    const ratio = dt / this.lastStep;
    this.lastStep = dt;
    this.joints.forEach((q, i) => {
      const o = this.old[i], dx = (q.x - o.x) * ratio, dy = (q.y - o.y) * ratio, dz = (q.z - o.z) * ratio, keep = Math.exp(-dt * 1.2);
      o.copy(q);
      q.x += dx * keep; q.y += dy * keep - 14 * dt * dt; q.z += dz * keep;
    });
    for (let n = 0; n < 6; n++) {
      STICKS.forEach(([a, b], i) => {
        const p = this.joints[a], q = this.joints[b], d = t1.subVectors(q, p), len = d.length() || 1e-6, off = ((len - this.lengths[i]) / len) * 0.5;
        p.addScaledVector(d, off); q.addScaledVector(d, -off);
      });
      this.joints.forEach((q, i) => {
        const o = this.old[i], r = i === J.head ? 0.17 : i < 3 ? 0.12 : 0.06, g = ground(q.x, q.z);
        if (g > o.y + 0.35) { q.x = o.x; q.z = o.z; } // a wall or crate: slide down it
        const floor = Math.min(g, o.y + 0.35) + r;
        if (q.y < floor) { q.y = floor; o.x += (q.x - o.x) * 0.35; o.z += (q.z - o.z) * 0.35; }
      });
    }
  }

  // --- bones ---

  private skin(scale: number): void {
    const j = this.joints, across = t4.subVectors(j[J.shoulder + 1], j[J.shoulder]), dead = this.dead > 0;
    if (dead) { // work out which way the chest faces now
      t1.subVectors(j[J.neck], j[J.hips]);
      this.facing.crossVectors(t1, across).normalize();
      if (this.facing.lengthSq() < 0.5) this.facing.set(0, 0, -1);
    }
    const f = this.facing, chestFront = t3.crossVectors(UP, across).normalize();
    if (dead) chestFront.copy(f);
    const chestUp = t2.subVectors(j[J.neck], j[J.hips]);
    this.bone(PELVIS, j[J.hips], chestUp, f, scale);
    this.bone(CHEST, j[J.neck], chestUp, chestFront, scale);
    if (dead) this.bone(HEAD, j[J.head], t1.subVectors(j[J.head], j[J.neck]), f, scale); else this.bone(HEAD, j[J.head], aimUp, aim, scale);
    // Cloth hangs from the back of the belt, or the scarf from the neck, and lags behind.
    const vx = this.lastVx * f.x + this.lastVz * f.z, back = this.coat.step(dead ? 0 : 1 / 60, vx * 0.1 + this.pace * 0.1), sway = this.coatSide.step(dead ? 0 : 1 / 60, (this.lastVx * -f.z + this.lastVz * f.x) * 0.07 + Math.sin(this.stride) * 0.06 * this.pace);
    const from = this.scarf ? j[J.neck] : j[J.hips];
    t1.copy(chestUp).normalize().multiplyScalar(-1).addScaledVector(f, -0.12 - Math.max(-0.1, back)).addScaledVector(pole.crossVectors(f, UP), -sway);
    this.bone(TAIL, aim.copy(from).addScaledVector(f, this.scarf ? -0.1 : -0.125).addScaledVector(UP, this.scarf ? 0 : 0.06), t1, f, scale);
    for (const s of [0, 1]) {
      this.bone(UPPER_ARM + s, j[J.shoulder + s], t1.subVectors(j[J.elbow + s], j[J.shoulder + s]), f, scale);
      this.bone(FOREARM + s, j[J.elbow + s], t1.subVectors(j[J.hand + s], j[J.elbow + s]), f, scale);
      this.bone(THIGH_BONE + s, j[J.hip + s], t1.subVectors(j[J.knee + s], j[J.hip + s]), f, scale);
      this.bone(SHIN_BONE + s, j[J.knee + s], t1.subVectors(j[J.ankle + s], j[J.knee + s]), f, scale);
      if (dead) this.bone(FOOT + s, j[J.ankle + s], t1.subVectors(j[J.knee + s], j[J.ankle + s]), f, scale);
      else { const y = this.legYaw!; this.bone(FOOT + s, j[J.ankle + s], UP, t1.set(-Math.sin(y), 0, -Math.cos(y)), scale); }
    }
    this.mesh.boundingSphere!.center.copy(j[J.hips]);
    this.gun.matrixWorldNeedsUpdate = true;
  }

  /** Stand a bone at `at`, its y axis along `up`, its front as near to `front` as that allows. */
  private bone(i: number, at: THREE.Vector3, up: THREE.Vector3, front: THREE.Vector3, scale: number): void {
    const y = by.copy(up).normalize(), z = bz.copy(front).addScaledVector(y, -front.dot(y));
    if (z.lengthSq() < 1e-4) z.set(y.y, 0, -y.x).addScaledVector(y, 0);
    z.normalize().negate();
    basis.makeBasis(bx.crossVectors(y, z), y, z);
    this.bones[i].matrix.compose(at, q1.setFromRotationMatrix(basis), ONE.setScalar(Math.max(0.001, scale)));
    this.bones[i].matrixWorldNeedsUpdate = true;
  }
}
const bx = v(), by = v(), bz = v(), SLIDE = new THREE.Vector3(-0.03, 0.045, 0.01), d1 = v(), d2 = v();

/** Two-bone inverse kinematics: put the middle joint on the side of `toward`, and pull `end` in if it is out of reach. */
function bend2(root: THREE.Vector3, end: THREE.Vector3, toward: THREE.Vector3, a: number, b: number, mid: THREE.Vector3): void {
  const d = d1.subVectors(end, root), far = d.length() || 1e-6, len = Math.min(far, (a + b) * 0.999);
  d.divideScalar(far);
  if (far > len) end.copy(root).addScaledVector(d, len);
  const x = (a * a - b * b + len * len) / (2 * len), h = Math.sqrt(Math.max(0, a * a - x * x));
  d2.copy(toward).addScaledVector(d, -toward.dot(d)).normalize();
  mid.copy(root).addScaledVector(d, x).addScaledVector(d2, h);
}
