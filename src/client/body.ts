// One person seen from outside. The pose is a set of joints; bones are only drawn between them.
// Alive, the joints come from the walk cycle and inverse kinematics. Dead, the same joints fall as a rag doll.
import * as THREE from 'three';
import { BODY } from '../sim/rules.ts';
import type { GameMap } from '../sim/map.ts';
import { HOLDS, Probe, gunGeometry, modelMaterial, part, personMaterial } from './models.ts';
import { GLOW, TEAM_COLOURS } from './palette.ts';
import { CASTS } from './shadows.ts';

/** Lengths of the sculpted body. They must match scripts/bake/human.py. */
const HIP = 0.84, THIGH = 0.38, SHIN = 0.38, ANKLE = 0.07, UPPER = 0.25, FORE = 0.23, SHOULDER = 0.16;
/** What hangs from each agent, and where: a scarf, a coat, nothing, a tail of hair. */
const HANGS = ['neck', 'belt', 'belt', 'head'] as const;
type Hang = (typeof HANGS)[number];
const KNOT = { y: 0.0675, z: 0.082 }; // the hair tie, from the middle of the head

/** Bones, in the order of the skeleton. */
const PELVIS = 0, CHEST = 1, HEAD = 2, TAIL = 3, UPPER_ARM = 4, FOREARM = 6, THIGH_BONE = 8, SHIN_BONE = 10, FOOT = 12, BONES = 14;

/** Low graphics get the same people with fewer triangles. */
let coarse = false;
export function useCoarseBodies(on: boolean): boolean { const changed = coarse !== on; coarse = on; return changed; }

/** Where each bone was when the body was sculpted, turned inside out. */
function restPose(hang: Hang): THREE.Matrix4[] {
  const at = (x: number, y: number, z: number, ux = 0, uy = 1) => {
    const Y = new THREE.Vector3(ux, uy, 0), Z = new THREE.Vector3(0, 0, 1);
    return new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(Y, Z), Y, Z).setPosition(x, y, z).invert();
  };
  const c = Math.sqrt(0.75), out = [at(0, 0.86, 0), at(0, 1.35, 0), at(0, 1.5, 0), hang === 'neck' ? at(0, 1.33, 0.11, 0, -1) : hang === 'head' ? at(0, 1.5 + KNOT.y, KNOT.z, 0, -1) : at(0, 0.92, 0.125, 0, -1)];
  const pair = (x: number, y: number, ux: number, uy: number) => { for (const s of [-1, 1]) out.push(at(x * s, y, 0, ux * s, uy)); };
  pair(SHOULDER, 1.275, 0.5, -c); pair(SHOULDER + UPPER * 0.5, 1.275 - UPPER * c, 0.5, -c);
  pair(0.09, 0.83, 0, -1); pair(0.09, 0.45, 0, -1); pair(0.09, ANKLE, 0, 1);
  return out;
}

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
  readonly mesh: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private gun: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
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
  /** Where the hips are. */
  get at(): THREE.Vector3 { return this.joints[J.hips]; }
  private hang: Hang;
  private probe = new Probe();
  private impulse = new THREE.Vector3();

  constructor(team: number, agent: number) {
    this.hang = HANGS[agent];
    const mat = personMaterial(agent, TEAM_COLOURS[team]);
    this.bones = Array.from({ length: BONES }, () => new THREE.Bone());
    this.mesh = new THREE.SkinnedMesh(part(`agent${agent}${coarse ? '-low' : ''}`), mat);
    this.mesh.add(...this.bones);
    this.mesh.bind(new THREE.Skeleton(this.bones, restPose(this.hang)), new THREE.Matrix4());
    this.mesh.boundingSphere = new THREE.Sphere(v(), 1.6);
    this.gun = new THREE.Mesh(gunGeometry(1), modelMaterial(TEAM_COLOURS[team], GLOW[agent]));
    this.gun.material.uniforms.probe = mat.uniforms.probe; // both stand in the same light
    this.mesh.layers.enable(CASTS); this.gun.layers.enable(CASTS);
    for (const o of [this.mesh, this.gun, ...this.bones]) o.matrixAutoUpdate = false;
    this.group.add(this.mesh, this.gun);
  }
  dispose(): void { this.mesh.material.dispose(); this.gun.material.dispose(); this.mesh.skeleton.dispose(); }

  fire(weapon: number): void { this.kick.velocity += [2.2, 2, 1.6, 4.5, 4.5][weapon]; }
  startReload(seconds: number): void { this.reload = this.reloadFor = seconds; }
  hit(dx: number, dz: number, killed: boolean): void { this.flash = 1; this.flinch.velocity += 2.4; if (killed) this.impulse.set(dx, 0.15, dz).multiplyScalar(3.4); }

  /** `ground` is the floor under a point, for the fall. */
  update(p: Look, dt: number, ground: (x: number, z: number) => number): void {
    this.flash = Math.max(0, this.flash - dt * 9);
    this.mesh.material.uniforms.flash.value = this.flash * 0.4;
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

  /** Sun and sky where this person stands. */
  light(map: GameMap, x: number, y: number, z: number, dt: number): void {
    this.probe.update(map, x, y, z, dt);
    (this.mesh.material.uniforms.probe.value as THREE.Vector2).set(this.probe.seen, this.probe.sky);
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
    const neck = j[J.neck].set(p.x + leanX * 0.45, p.y + headY - 0.15 + breath, p.z + leanZ * 0.45).addScaledVector(fwd, -0.02 + this.kneel * 0.03 - flinch * 0.12);

    // Shoulders: turned a little, as someone holding a stock does.
    const long = p.weapon !== 1, twist = long ? 0.42 : 0.12;
    t1.copy(side).multiplyScalar(Math.cos(twist)).addScaledVector(fwd, -Math.sin(twist));
    j[J.shoulder].copy(neck).addScaledVector(t1, -SHOULDER).y -= 0.075;
    j[J.shoulder + 1].copy(neck).addScaledVector(t1, SHOULDER).y -= 0.075;

    // The gun follows the aim; both hands follow the gun.
    const down = this.reload > 0 ? curve(1 - this.reload / this.reloadFor, 0, 0.12, 0.8, 1) : 0, pitch = p.pitch - down * 0.25 + kick * 0.35;
    aim.copy(fwd).multiplyScalar(Math.cos(pitch)).addScaledVector(UP, Math.sin(pitch));
    aimUp.copy(fwd).multiplyScalar(-Math.sin(pitch)).addScaledVector(UP, Math.cos(pitch));
    aimSide.crossVectors(aim, aimUp);
    const hold = HOLDS[p.weapon], grip = t2.copy(neck).addScaledVector(aimSide, long ? 0.09 : 0.03).addScaledVector(aim, (long ? 0.25 : 0.4) - kick * 0.05).addScaledVector(aimUp, -0.09 - down * 0.06 - this.kneel * 0.1);
    grip.y += (Math.sin(this.stride * 2) * 0.008) * this.pace;
    basis.makeBasis(aimSide, aimUp, t3.copy(aim).negate());
    this.gun.matrix.copy(basis).setPosition(grip);
    this.gun.geometry = gunGeometry(p.weapon);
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
      // The bone ends at the wrist, and the fingers close a little beyond it.
      j[J.hand + s].addScaledVector(t3.subVectors(j[J.shoulder + s], j[J.hand + s]).normalize(), 0.07);
      bend2(j[J.shoulder + s], j[J.hand + s], pole, UPPER, FORE, j[J.elbow + s]);
    }

    for (const s of [0, 1]) {
      const out = s ? 0.09 : -0.09, phase = this.stride + s * Math.PI, swing = Math.sin(phase), lift = Math.max(0, Math.cos(phase));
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
    if (this.hang === 'head') {
      if (dead) from.copy(j[J.head]).addScaledVector(f, -KNOT.z).addScaledVector(t1.subVectors(j[J.head], j[J.neck]).normalize(), KNOT.y);
      else from.copy(j[J.head]).addScaledVector(aim, -KNOT.z).addScaledVector(aimUp, KNOT.y);
    } else if (this.hang === 'neck') from.copy(j[J.neck]).addScaledVector(f, -0.11).addScaledVector(UP, -0.02);
    else from.copy(j[J.hips]).addScaledVector(f, -0.125).addScaledVector(UP, 0.06);
    t1.copy(chestUp).normalize().multiplyScalar(-1).addScaledVector(f, -0.12 - Math.max(-0.1, back)).addScaledVector(pole.crossVectors(f, UP), -sway);
    this.bone(TAIL, from, t1, f, scale);
    for (const s of [0, 1]) {
      this.limb(UPPER_ARM + s, j[J.shoulder + s], j[J.elbow + s], f, scale);
      this.limb(FOREARM + s, j[J.elbow + s], j[J.hand + s], f, scale);
      this.limb(THIGH_BONE + s, j[J.hip + s], j[J.knee + s], f, scale);
      this.limb(SHIN_BONE + s, j[J.knee + s], j[J.ankle + s], f, scale);
      if (dead) this.bone(FOOT + s, j[J.ankle + s], t1.subVectors(j[J.knee + s], j[J.ankle + s]), f, scale);
      else { const y = this.legYaw!; this.bone(FOOT + s, j[J.ankle + s], UP, t1.set(-Math.sin(y), 0, -Math.cos(y)), scale); }
    }
    this.mesh.boundingSphere!.center.copy(j[J.hips]);
    this.gun.matrixWorldNeedsUpdate = true;
  }

  /** A limb hangs with its front ahead; as it swings forward its front swings up with it. */
  private limb(i: number, from: THREE.Vector3, to: THREE.Vector3, f: THREE.Vector3, scale: number): void {
    t1.subVectors(to, from).normalize();
    this.bone(i, from, t1, t2.copy(f).multiplyScalar(Math.max(0.02, -t1.y)).addScaledVector(UP, t1.dot(f)), scale);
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
const from = v(), bx = v(), by = v(), bz = v(), SLIDE = new THREE.Vector3(-0.03, 0.045, 0.01), d1 = v(), d2 = v();

/** Two-bone inverse kinematics: put the middle joint on the side of `toward`, and pull `end` in if it is out of reach. */
function bend2(root: THREE.Vector3, end: THREE.Vector3, toward: THREE.Vector3, a: number, b: number, mid: THREE.Vector3): void {
  const d = d1.subVectors(end, root), far = d.length() || 1e-6, len = Math.min(far, (a + b) * 0.999);
  d.divideScalar(far);
  if (far > len) end.copy(root).addScaledVector(d, len);
  const x = (a * a - b * b + len * len) / (2 * len), h = Math.sqrt(Math.max(0, a * a - x * x));
  d2.copy(toward).addScaledVector(d, -toward.dot(d)).normalize();
  mid.copy(root).addScaledVector(d, x).addScaledVector(d2, h);
}
