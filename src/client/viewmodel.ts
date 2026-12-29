// The gun and hands in front of the camera. Purely cosmetic: it reads the simulation, never changes it.
import * as THREE from 'three';
import { MOVE, WEAPONS } from '../sim/rules.ts';
import { GLOW } from './palette.ts';
import type { GameMap } from '../sim/map.ts';
import type { Player } from '../sim/world.ts';
import { HOLDS, KIND, Probe, modelMaterial, part, personMaterial } from './models.ts';

interface Gun { root: THREE.Group; mag: THREE.Object3D; slide: THREE.Object3D }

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
  private left: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; private right: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; private skins: THREE.ShaderMaterial[] = [];
  private worn = -1; private mat = modelMaterial('#1f9195', GLOW[0], true); private probe = new Probe();
  private casting = 0; private spark: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private rig = new THREE.Group();
  private flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private back = new Spring(420, 26); private rise = new Spring(300, 20); private roll = new Spring(260, 18);
  private swayX = new Spring(160, 20); private swayY = new Spring(160, 20); private dip = new Spring(170, 17);
  private slideBack = 0; private flashLeft = 0; private bob = 0; private bobAmount = 0;

  constructor() {
    const mesh = (name: string) => new THREE.Mesh(part(name), this.mat);
    this.guns = WEAPONS.map((_, i) => { const g = { root: new THREE.Group(), mag: mesh(`gun${i}-mag`), slide: mesh(`gun${i}-slide`) }; g.root.add(mesh(`gun${i}-body`), g.mag, g.slide); return g; });
    this.left = new THREE.Mesh(part('arm0'), personMaterial(0, '#fff', true)); this.right = new THREE.Mesh(part('arm0'), this.left.material);
    this.left.rotation.order = this.right.rotation.order = 'YXZ';
    this.left.scale.x = -1;
    this.spark = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 1), new THREE.MeshBasicMaterial());
    this.rig.add(this.spark);
    this.guns.forEach((g) => this.rig.add(g.root));
    this.rig.add(this.left, this.right);
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), new THREE.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flash.visible = false;
    this.rig.add(this.flash);
    this.scene.add(this.rig);
    this.rig.matrixAutoUpdate = true;
    // Hands and gun stand in the world's own directions, so the sun falls on them from where it really is.
    this.scene.rotation.order = 'YXZ';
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

  /** Match the sun and sky around the player, and the way they look. */
  light(map: GameMap, eye: THREE.Camera, dt: number): void {
    this.probe.update(map, eye.position.x, eye.position.y - 1.3, eye.position.z, dt);
    (this.mat.uniforms.probe.value as THREE.Vector2).set(this.probe.seen, this.probe.sky);
    this.left.material.uniforms.probe = this.mat.uniforms.probe;
    this.scene.quaternion.copy(eye.quaternion); this.camera.quaternion.copy(eye.quaternion);
  }

  update(p: Player, turnX: number, turnY: number, dt: number): void {
    if (this.worn !== p.agent) {
      this.worn = p.agent;
      (this.mat.uniforms.tint.value as THREE.Color[])[KIND.glow].set(GLOW[p.agent]);
      this.spark.material.color.set(GLOW[p.agent]);
      this.left.geometry = this.right.geometry = part(`arm${p.agent}`);
      this.left.material = this.right.material = this.skins[p.agent] ??= personMaterial(p.agent, '#fff', true);
    }
    const held = p.guns[p.slot], g = this.guns[held], w = WEAPONS[held], h = HOLDS[held];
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
    g.mag.position.set(h.magHome.x - out * 0.05, h.magHome.y - out * 0.26, h.magHome.z + out * 0.06);
    const toMag = curve(t, [[0.03, 0], [0.13, 1], [0.6, 1], [0.7, 0]]);
    const toSlide = curve(t, [[0.66, 0], [0.76, 1], [0.86, 1], [0.97, 0]]);
    this.slideBack = Math.max(curve(t, [[0.76, 0], [0.81, 1], [0.85, 0]]), this.slideBack - dt * 14, 0);
    g.slide.position.z = this.slideBack * 0.03;

    this.right.position.copy(h.grip);
    this.left.position.copy(h.support)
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
    this.flash.position.copy(h.muzzle);
  }
}
const CAST = 0.5, CAST_HAND = new THREE.Vector3(), SPARK = new THREE.Vector3(0.035, 0.075, -0.03);
const MAG_HAND = new THREE.Vector3(), MAG_GRIP = new THREE.Vector3(-0.012, -0.055, 0), SLIDE_HAND = new THREE.Vector3();

/** Resting place of each gun, in WEAPONS order. */
const HOME = [[0.15, -0.165, -0.36], [0.12, -0.13, -0.42], [0.14, -0.15, -0.38], [0.15, -0.165, -0.37], [0.15, -0.17, -0.34]];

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
