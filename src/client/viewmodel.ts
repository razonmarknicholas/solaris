// The gun and hands in front of the camera. Purely cosmetic: it reads the simulation, never changes it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MOVE, WEAPONS } from '../sim/rules.ts';
import { GLOW } from './palette.ts';
import type { Player } from '../sim/world.ts';

const INK = '#22363d', STEEL = '#51666c', BONE = '#eee4d2', HOT = '#ea5530', GLOVE = '#2b4a50', SLEEVE = '#d9cdb8';

function paint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = out.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  out.deleteAttribute('uv');
  return out;
}

/** Extrude a side profile. Points are [forward, up] in centimetres; width is in centimetres. */
function plate(pts: [number, number][], width: number, color: string, bevel = 0.35): THREE.BufferGeometry {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x / 100, y / 100)));
  const b = bevel / 100, depth = width / 100 - 2 * b;
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 2 });
  g.translate(0, 0, -depth / 2).rotateY(Math.PI / 2);
  return paint(g, color);
}

function tube(from: number, to: number, y: number, r: number, color: string): THREE.BufferGeometry {
  return paint(new THREE.CylinderGeometry(r / 100, r / 100, (to - from) / 100, 14).rotateX(Math.PI / 2).translate(0, y / 100, -(from + to) / 200), color);
}

/** A gloved hand and forearm. The origin is the middle of the palm. */
function hand(side: 1 | -1, glow: string): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r: number, color: string) => {
    const d = b.clone().sub(a), g = new THREE.CapsuleGeometry(r, d.length(), 4, 10);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    parts.push(paint(g, color));
  };
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x * side, y, z);
  limb(v(0.018, -0.012, 0.012), v(0.02, -0.004, -0.018), 0.026, GLOVE);
  for (let i = 0; i < 4; i++) {
    const z = 0.022 - i * 0.018;
    limb(v(0.024, 0.008, z), v(-0.006, 0.022 - 0.045, z - 0.004), 0.0095, GLOVE);
    limb(v(-0.006, 0.022 - 0.045, z - 0.004), v(-0.026, -0.006, z - 0.004), 0.009, GLOVE);
  }
  limb(v(0.022, 0.012, 0.01), v(0.0, 0.034, -0.026), 0.0105, GLOVE);
  limb(v(0.026, -0.022, 0.035), v(0.05, -0.06, 0.09), 0.026, glow);
  parts.push(paint(new THREE.BoxGeometry(0.012, 0.03, 0.04).translate(0.047 * side, -0.002, 0.004), glow));
  limb(v(0.05, -0.06, 0.09), v(0.17, -0.24, 0.36), 0.04, SLEEVE);
  return mergeGeometries(parts)!;
}

interface Gun { root: THREE.Group; mag: THREE.Object3D; slide: THREE.Object3D; magHome: THREE.Vector3; grip: THREE.Vector3; support: THREE.Vector3; muzzle: THREE.Vector3 }

/** Piecewise animation curve with eased segments. */
function curve(t: number, keys: readonly (readonly [number, number])[]): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i], [t0, v0] = keys[i - 1];
    if (t <= t1) { const k = (t - t0) / (t1 - t0); return v0 + (v1 - v0) * k * k * (3 - 2 * k); }
  }
  return keys[keys.length - 1][1];
}

class Spring {
  value = 0; velocity = 0;
  private stiffness: number; private damping: number;
  constructor(stiffness: number, damping: number) { this.stiffness = stiffness; this.damping = damping; }
  step(dt: number, target = 0): number {
    for (let left = Math.min(dt, 0.1); left > 0; left -= 0.004) {
      const h = Math.min(left, 0.004);
      this.velocity += ((target - this.value) * this.stiffness - this.velocity * this.damping) * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
}

export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(56, 1, 0.01, 5);
  private guns: Gun[];
  private left: THREE.Mesh; private right: THREE.Mesh;
  /** Gloves in the agent's own light, built when first worn. */
  private gloves: [THREE.BufferGeometry, THREE.BufferGeometry][] = []; private worn = -1;
  private casting = 0; private spark: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private rig = new THREE.Group();
  private flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private back = new Spring(420, 26); private rise = new Spring(300, 20); private roll = new Spring(260, 18);
  private swayX = new Spring(160, 20); private swayY = new Spring(160, 20); private dip = new Spring(170, 17);
  private slideBack = 0; private flashLeft = 0; private bob = 0; private bobAmount = 0;

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 });
    const mesh = (parts: THREE.BufferGeometry[]) => new THREE.Mesh(mergeGeometries(parts)!, mat);
    this.guns = BUILDERS.map((b) => b(mesh));
    this.left = new THREE.Mesh(undefined, mat); this.right = new THREE.Mesh(undefined, mat);
    this.spark = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 1), new THREE.MeshBasicMaterial());
    this.rig.add(this.spark);
    this.guns.forEach((g) => this.rig.add(g.root));
    this.rig.add(this.left, this.right);
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), new THREE.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flash.visible = false;
    this.rig.add(this.flash);
    const sun = new THREE.DirectionalLight('#ffe2bf', 2.6);
    sun.position.set(-0.7, 1, 0.5);
    this.scene.add(this.rig, sun, new THREE.HemisphereLight('#cfe6ea', '#7d6350', 1.7));
  }

  fire(weapon: number): void {
    const p = [1, 1.25, 0.7, 2.1, 2.3][weapon];
    this.back.velocity += 1.5 * p; this.rise.velocity += 1.5 * p; this.roll.velocity += (Math.random() - 0.5) * 1.6;
    this.slideBack = 1; this.flashLeft = 0.035;
    this.flash.rotation.z = Math.random() * 7;
    this.flash.scale.setScalar([1, 0.7, 0.75, 1.3, 1.4][weapon] * (0.8 + Math.random() * 0.5));
  }

  cast(): void { this.casting = CAST; }
  land(speed: number): void { this.dip.velocity -= Math.min(0.9, speed * 0.13); }

  update(p: Player, turnX: number, turnY: number, dt: number): void {
    if (this.worn !== p.agent) {
      this.worn = p.agent;
      const [l, r] = (this.gloves[p.agent] ??= [hand(-1, GLOW[p.agent]), hand(1, GLOW[p.agent])]);
      this.left.geometry = l; this.right.geometry = r;
      this.spark.material.color.set(GLOW[p.agent]);
    }
    const held = p.guns[p.slot], g = this.guns[held], w = WEAPONS[held];
    this.guns.forEach((x) => { x.root.visible = x === g; });

    const speed = Math.hypot(p.vx, p.vz);
    this.bob += speed * dt * 3.3;
    this.bobAmount += ((p.grounded ? speed / MOVE.runSpeed : 0) - this.bobAmount) * Math.min(1, dt * 10);
    const per = dt > 0 ? 1 / dt : 0, lim = (v: number) => Math.max(-1, Math.min(1, v));
    const sx = this.swayX.step(dt, lim(turnX * per * 0.12)), sy = this.swayY.step(dt, lim(turnY * per * 0.12));
    const back = this.back.step(dt), rise = this.rise.step(dt), roll = this.roll.step(dt), dip = this.dip.step(dt);
    const equip = p.equipping / w.equip, down = equip * equip;
    const t = p.reloading > 0 ? 1 - p.reloading / w.reload : 0;
    const tilt = curve(t, [[0, 0], [0.12, 1], [0.66, 1], [0.8, 0.55], [1, 0]]);
    const jolt = curve(t, [[0.56, 0], [0.6, 1], [0.68, 0], [0.8, 0], [0.84, 0.8], [0.93, 0]]);

    const home = HOME[held];
    this.rig.position.set(
      home[0] + sx * 0.03 + Math.sin(this.bob) * 0.007 * this.bobAmount - tilt * 0.03,
      home[1] - sy * 0.03 - Math.abs(Math.cos(this.bob)) * 0.008 * this.bobAmount + dip * 0.6 - down * 0.24 - p.crouch * 0.008 + tilt * 0.015 + jolt * 0.012,
      home[2] + back * 0.9,
    );
    this.rig.rotation.set(rise * 1.1 - down * 0.7 + tilt * 0.22 - sy * 0.08, sx * 0.12 + tilt * 0.12, roll - sx * 0.12 - tilt * 0.5, 'YXZ');

    // Magazine: the hand pulls it out and down, brings a fresh one up, seats it, then works the slide.
    const out = curve(t, [[0.14, 0], [0.34, 1], [0.4, 1], [0.58, 0]]);
    g.mag.position.set(g.magHome.x - out * 0.05, g.magHome.y - out * 0.26, g.magHome.z + out * 0.06);
    const toMag = curve(t, [[0.03, 0], [0.13, 1], [0.6, 1], [0.7, 0]]);
    const toSlide = curve(t, [[0.66, 0], [0.76, 1], [0.86, 1], [0.97, 0]]);
    this.slideBack = Math.max(curve(t, [[0.76, 0], [0.81, 1], [0.85, 0]]), this.slideBack - dt * 14, 0);
    g.slide.position.z = this.slideBack * 0.03;

    this.right.position.copy(g.grip);
    this.left.position.copy(g.support)
      .lerp(MAG_HAND.copy(g.mag.position).add(MAG_GRIP), toMag)
      .lerp(SLIDE_HAND.set(-0.03, 0.045, 0.01 + this.slideBack * 0.03), toSlide);
    this.left.rotation.set(0, 0, toMag * 0.4);
    // A skill: the off hand leaves the gun, opens forward with a spark in it, and comes back.
    this.casting = Math.max(0, this.casting - dt);
    const c = this.casting > 0 ? 1 - this.casting / CAST : 0, reach = curve(c, [[0, 0], [0.3, 1], [0.6, 1], [1, 0]]);
    this.left.position.lerp(CAST_HAND.set(-0.29, 0.02, -0.14), reach);
    this.left.rotation.x += reach * 0.9; this.left.rotation.z -= reach * 0.7;
    this.rig.rotation.z -= reach * 0.1;
    this.spark.visible = c > 0.05 && c < 0.62;
    this.spark.position.copy(this.left.position).add(SPARK); this.spark.rotation.y += dt * 9;
    this.spark.scale.setScalar(Math.max(0.01, curve(c, [[0.05, 0], [0.3, 1], [0.48, 1.3], [0.62, 0]])));

    this.flashLeft -= dt;
    this.flash.visible = this.flashLeft > 0;
    this.flash.position.copy(g.muzzle);
  }
}
const CAST = 0.5, CAST_HAND = new THREE.Vector3(), SPARK = new THREE.Vector3(0.035, 0.075, -0.03);
const MAG_HAND = new THREE.Vector3(), MAG_GRIP = new THREE.Vector3(-0.012, -0.055, 0), SLIDE_HAND = new THREE.Vector3();

type Mesher = (parts: THREE.BufferGeometry[]) => THREE.Mesh;
/** Resting place of each gun, in WEAPONS order. */
const HOME = [[0.15, -0.165, -0.36], [0.12, -0.13, -0.42], [0.14, -0.15, -0.38], [0.15, -0.165, -0.37], [0.15, -0.17, -0.34]];
const BUILDERS: readonly ((mesh: Mesher) => Gun)[] = [rifle, pistol, smg, shotgun, sniper];

/** Where hands go on a gun, relative to its own origin: x right, y up, z back. */
export function gunHolds(weapon: number): { grip: THREE.Vector3; support: THREE.Vector3; mag: THREE.Vector3 } {
  const g = BUILDERS[weapon]((parts) => { parts.forEach((p) => p.dispose()); return new THREE.Mesh(); });
  return { grip: g.grip, support: g.support, mag: g.magHome.clone().add(MAG_GRIP) };
}

/** A whole gun as one geometry, for other players' hands and for guns on the ground. */
export function gunGeometry(weapon: number): THREE.BufferGeometry {
  const g = BUILDERS[weapon]((parts) => new THREE.Mesh(mergeGeometries(parts)!));
  g.mag.position.copy(g.magHome);
  g.root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  g.root.traverse((o) => { if (o instanceof THREE.Mesh) parts.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); });
  return mergeGeometries(parts)!;
}

function rifle(mesh: Mesher): Gun {
  const root = new THREE.Group();
  root.add(mesh([
    plate([[-4, -2.2], [21, -2.2], [23, 0], [23, 3.4], [-3, 3.4], [-6, 1.5]], 4, INK),
    plate([[-24, -7], [-21.5, -7], [-6, -1.6], [-5, 1.8], [-22, 2.4], [-24, 1.6]], 3.4, BONE),
    plate([[-25.2, -7.4], [-24, -7.4], [-24, 2.4], [-25.2, 2.4]], 3.2, INK, 0.2),
    plate([[21, -1.8], [42, -0.6], [42, 2.4], [40, 3.6], [21, 3.6]], 4.4, BONE),
    plate([[27, -1.6], [30, -1.4], [30, 3.7], [27, 3.7]], 4.9, HOT, 0.25),
    plate([[-1, -2], [3.4, -2], [1.2, -10.5], [-3.6, -10.5]], 3, INK),
    plate([[4, -2], [9.5, -2], [9.2, -4.6], [5, -4.9]], 0.9, STEEL, 0.15),
    plate([[-2, 3.4], [38, 3.4], [38, 4.3], [-2, 4.3]], 1.8, STEEL, 0.15),
    plate([[0, 4.2], [3, 4.2], [2.4, 6.6], [0.8, 6.6]], 2.4, INK, 0.2),
    plate([[35, 4.2], [37.4, 4.2], [36.6, 6.8], [35.8, 6.8]], 0.7, HOT, 0.1),
    tube(41, 56, 1.4, 0.85, STEEL), tube(52, 59, 1.4, 1.35, INK),
  ]));
  const mag = mesh([plate([[0, 0], [5.4, 0], [6.4, -7], [8.6, -13], [3.4, -14.2], [1, -8]], 2.5, STEEL), plate([[3.2, -13.2], [8.9, -12], [8.8, -13.6], [3, -15]], 2.9, HOT, 0.2)]);
  const slide = mesh([plate([[4, 1.2], [12, 1.2], [12, 2.6], [4, 2.6]], 4.7, STEEL, 0.15)]);
  root.add(mag, slide);
  return { root, mag, slide, magHome: new THREE.Vector3(0, -0.02, -0.11), grip: new THREE.Vector3(0, -0.055, -0.004), support: new THREE.Vector3(0, -0.012, -0.33), muzzle: new THREE.Vector3(0, 0.014, -0.63) };
}

function pistol(mesh: Mesher): Gun {
  const root = new THREE.Group();
  root.add(mesh([
    plate([[-3.4, -1.4], [15, -1.4], [15, 0.6], [-3.4, 0.6]], 2.7, INK, 0.25),
    plate([[-3.2, -1.2], [2.4, -1.2], [1, -10], [-5, -10]], 2.9, BONE),
    plate([[3, -1.2], [7.6, -1.2], [7.2, -3.8], [3.6, -4]], 0.8, STEEL, 0.15),
  ]));
  const slide = mesh([
    plate([[-4, 0.6], [16, 0.6], [16.4, 1.4], [15.6, 3.7], [-3.4, 3.7]], 2.8, STEEL),
    plate([[10.5, 0.7], [12, 0.7], [12, 3.75], [10.5, 3.75]], 3.0, HOT, 0.15),
    plate([[-3, 3.6], [-1.4, 3.6], [-1.6, 4.5], [-2.8, 4.5]], 2, INK, 0.15), plate([[14, 3.6], [15.4, 3.6], [15, 4.6], [14.4, 4.6]], 0.6, HOT, 0.1),
    tube(15, 17.2, 2.2, 0.75, INK),
  ]);
  const mag = mesh([plate([[-4.4, -9.4], [0.6, -9.4], [0.4, -10.9], [-4.9, -10.9]], 3, HOT, 0.2), plate([[-2.8, -1.6], [1.6, -1.6], [0.5, -9.6], [-4.2, -9.6]], 2, STEEL, 0.2)]);
  root.add(mag, slide);
  return { root, mag, slide, magHome: new THREE.Vector3(), grip: new THREE.Vector3(0, -0.045, 0.008), support: new THREE.Vector3(-0.006, -0.06, 0.004), muzzle: new THREE.Vector3(0, 0.022, -0.2) };
}

function smg(mesh: Mesher): Gun {
  const root = new THREE.Group();
  root.add(mesh([
    plate([[-3, -2], [18, -2], [20, 0], [20, 3.2], [-3, 3.2]], 3.8, BONE),
    plate([[-18, -4.6], [-16.4, -4.6], [-16.4, 0.4], [-3, 0.8], [-3, 2.2], [-18, 2.4]], 1.4, INK, 0.2),
    plate([[-1, -1.8], [3, -1.8], [1.2, -10], [-3.2, -10]], 2.9, INK),
    plate([[3.6, -1.8], [8, -1.8], [7.6, -4.2], [4.2, -4.4]], 0.8, STEEL, 0.15),
    plate([[12, -1.8], [15.4, -1.8], [15, -7.6], [12.6, -7.6]], 2.4, INK),
    plate([[-2, 3.2], [18, 3.2], [18, 4], [-2, 4]], 1.6, STEEL, 0.15),
    plate([[0, 4], [2.4, 4], [2, 5.8], [0.4, 5.8]], 2, INK, 0.2), plate([[16, 4], [17.8, 4], [17.3, 6], [16.5, 6]], 0.6, HOT, 0.1),
    plate([[17, -2.1], [18.6, -2.1], [18.6, 3.3], [17, 3.3]], 4.2, HOT, 0.2),
    tube(19, 29, 1, 1.5, INK),
  ]));
  const mag = mesh([plate([[0, 0], [3.4, 0], [4, -15], [0.6, -15]], 2, STEEL), plate([[0.4, -14.2], [4.2, -14.2], [4.2, -15.6], [0.4, -15.6]], 2.4, HOT, 0.2)]);
  const slide = mesh([plate([[5, 1], [12, 1], [12, 2.3], [5, 2.3]], 4.4, STEEL, 0.15)]);
  root.add(mag, slide);
  return { root, mag, slide, magHome: new THREE.Vector3(0, -0.02, -0.08), grip: new THREE.Vector3(0, -0.055, -0.002), support: new THREE.Vector3(0, -0.05, -0.14), muzzle: new THREE.Vector3(0, 0.01, -0.33) };
}

function shotgun(mesh: Mesher): Gun {
  const root = new THREE.Group();
  root.add(mesh([
    plate([[-4, -2.4], [16, -2.4], [18, 0], [18, 3.6], [-3, 3.6], [-6, 1.2]], 4.4, INK),
    plate([[-25, -8], [-22, -8], [-6, -1.8], [-5, 1.6], [-23, 1.8], [-25, 1]], 3.8, HOT),
    plate([[-26.2, -8.2], [-25, -8.2], [-25, 1.8], [-26.2, 1.8]], 3.4, INK, 0.2),
    plate([[-1, -2.2], [3.4, -2.2], [0.8, -10], [-3.8, -10]], 3, INK),
    plate([[4, -2.2], [9.5, -2.2], [9.2, -4.8], [5, -5.1]], 0.9, STEEL, 0.15),
    tube(17, 52, 2.2, 1.7, STEEL), tube(17, 46, -1.2, 1.4, INK), tube(50, 53, 2.2, 2.1, INK),
    plate([[49, 4], [50.6, 4], [50.2, 5.4], [49.4, 5.4]], 0.7, HOT, 0.1),
  ]));
  const mag = mesh([plate([[0, 0], [6.6, 0], [6.6, -7], [0.4, -7]], 3, STEEL), plate([[0.2, -6], [6.8, -6], [6.8, -7.6], [0.2, -7.6]], 3.4, BONE, 0.2)]);
  const slide = mesh([plate([[25, -3.2], [40, -3.2], [40, 0.2], [25, 0.2]], 4.4, BONE)]);
  root.add(mag, slide);
  return { root, mag, slide, magHome: new THREE.Vector3(0, -0.022, -0.09), grip: new THREE.Vector3(0, -0.055, -0.004), support: new THREE.Vector3(0, -0.026, -0.32), muzzle: new THREE.Vector3(0, 0.022, -0.57) };
}

function sniper(mesh: Mesher): Gun {
  const root = new THREE.Group();
  root.add(mesh([
    plate([[-4, -2.2], [22, -2.2], [24, 0], [24, 2.8], [-3, 2.8], [-6, 1.2]], 3.8, BONE),
    plate([[-27, -8], [-23.5, -8], [-14, -3.4], [-6, -1.6], [-5, 1.6], [-25, 3], [-27, 2.4]], 3.4, BONE),
    plate([[-20, 2.4], [-9, 1.8], [-9, 3.2], [-20, 4]], 2.8, INK, 0.25),
    plate([[-28.2, -8.2], [-27, -8.2], [-27, 2.8], [-28.2, 2.8]], 3.2, INK, 0.2),
    plate([[-1, -2], [3.4, -2], [1, -10.5], [-3.6, -10.5]], 3, INK),
    plate([[4, -2], [9.5, -2], [9.2, -4.6], [5, -4.9]], 0.9, STEEL, 0.15),
    plate([[23, -1.6], [44, -0.6], [44, 1.8], [23, 2.6]], 3.8, INK),
    plate([[30, -1.5], [33, -1.4], [33, 2.7], [30, 2.7]], 4.2, HOT, 0.25),
    tube(43, 74, 1, 0.95, STEEL), tube(70, 79, 1, 1.6, INK),
    plate([[1, 2.6], [3, 2.6], [3, 5], [1, 5]], 1.4, STEEL, 0.15), plate([[13, 2.6], [15, 2.6], [15, 5], [13, 5]], 1.4, STEEL, 0.15),
    tube(-4, 20, 6.4, 1.7, INK), tube(17, 23, 6.4, 2.4, INK), tube(-6, -2, 6.4, 2.1, INK), tube(22.6, 23.2, 6.4, 2.1, HOT),
  ]));
  const mag = mesh([plate([[0, 0], [7, 0], [7.4, -5.4], [0.8, -5.4]], 2.6, STEEL), plate([[0.6, -4.8], [7.6, -4.8], [7.6, -6.2], [0.6, -6.2]], 3, HOT, 0.2)]);
  const slide = mesh([paint(new THREE.CapsuleGeometry(0.006, 0.045, 4, 8).rotateZ(-1.1).translate(0.04, 0.0, -0.05), STEEL), paint(new THREE.SphereGeometry(0.012, 10, 8).translate(0.064, -0.012, -0.05), INK)]);
  root.add(mag, slide);
  return { root, mag, slide, magHome: new THREE.Vector3(0, -0.02, -0.12), grip: new THREE.Vector3(0, -0.055, -0.004), support: new THREE.Vector3(0, -0.018, -0.3), muzzle: new THREE.Vector3(0, 0.01, -0.83) };
}

function flashTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64);
  const r = g.createRadialGradient(0, 0, 0, 0, 0, 62);
  r.addColorStop(0, 'rgba(255,250,230,1)'); r.addColorStop(0.25, 'rgba(255,190,100,.9)'); r.addColorStop(1, 'rgba(255,90,40,0)');
  g.fillStyle = r;
  g.beginPath();
  for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2, k = i % 2 ? 20 : 62 - (i % 4) * 9; g.lineTo(Math.cos(a) * k, Math.sin(a) * k); }
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
