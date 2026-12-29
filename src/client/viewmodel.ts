// The gun and hands in front of the camera. Purely cosmetic: it reads the simulation, never changes it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MOVE, WEAPONS } from '../sim/rules.ts';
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
function hand(side: 1 | -1): THREE.BufferGeometry {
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
  limb(v(0.026, -0.022, 0.035), v(0.05, -0.06, 0.09), 0.026, HOT);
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
  private rig = new THREE.Group();
  private flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private back = new Spring(420, 26); private rise = new Spring(300, 20); private roll = new Spring(260, 18);
  private swayX = new Spring(160, 20); private swayY = new Spring(160, 20); private dip = new Spring(170, 17);
  private slideBack = 0; private flashLeft = 0; private bob = 0; private bobAmount = 0;

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 });
    const mesh = (parts: THREE.BufferGeometry[]) => new THREE.Mesh(mergeGeometries(parts)!, mat);
    this.guns = [rifle(mesh), pistol(mesh)];
    this.left = mesh([hand(-1)]); this.right = mesh([hand(1)]);
    this.guns.forEach((g) => this.rig.add(g.root));
    this.rig.add(this.left, this.right);
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), new THREE.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flash.visible = false;
    this.rig.add(this.flash);
    const sun = new THREE.DirectionalLight('#ffe2bf', 2.6);
    sun.position.set(-0.7, 1, 0.5);
    this.scene.add(this.rig, sun, new THREE.HemisphereLight('#cfe6ea', '#7d6350', 1.7));
  }

  fire(slot: number): void {
    const p = slot === 1 ? 1.25 : 1;
    this.back.velocity += 1.5 * p; this.rise.velocity += 1.5 * p; this.roll.velocity += (Math.random() - 0.5) * 1.6;
    this.slideBack = 1; this.flashLeft = 0.035;
    this.flash.rotation.z = Math.random() * 7;
    this.flash.scale.setScalar((slot === 1 ? 0.7 : 1) * (0.8 + Math.random() * 0.5));
  }

  land(speed: number): void { this.dip.velocity -= Math.min(0.9, speed * 0.13); }

  update(p: Player, turnX: number, turnY: number, dt: number): void {
    const g = this.guns[p.slot], w = WEAPONS[p.slot];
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

    const home = p.slot === 0 ? [0.15, -0.165, -0.36] : [0.12, -0.13, -0.42];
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

    this.flashLeft -= dt;
    this.flash.visible = this.flashLeft > 0;
    this.flash.position.copy(g.muzzle);
  }
}
const MAG_HAND = new THREE.Vector3(), MAG_GRIP = new THREE.Vector3(-0.012, -0.055, 0), SLIDE_HAND = new THREE.Vector3();

type Mesher = (parts: THREE.BufferGeometry[]) => THREE.Mesh;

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
