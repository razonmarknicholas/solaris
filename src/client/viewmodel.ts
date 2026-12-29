// The gun and hands in front of the camera. Purely cosmetic: it reads the simulation, never changes it.
import * as THREE from 'three';
import { MOVE, WEAPONS } from '../sim/rules.ts';
import { GLOW } from './palette.ts';
import type { GameMap } from '../sim/map.ts';
import type { Player } from '../sim/world.ts';
import type { Skill } from '../sim/agents.ts';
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
  private rig = new THREE.Group(); private halo: THREE.Sprite;
  private flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private back = new Spring(420, 26); private rise = new Spring(300, 20); private roll = new Spring(260, 18);
  private swayX = new Spring(160, 20); private swayY = new Spring(160, 20); private dip = new Spring(170, 17);
  private yawKick = new Spring(300, 22); private lean = new Spring(60, 12); private air = new Spring(90, 13); private low = new Spring(120, 18); private landRoll = new Spring(140, 12);
  private slideBack = 0; private flashLeft = 0; private bob = 0; private bobAmount = 0; private clock = 0; private held = -1;
  private inspecting = 0; private ejectLater = 0; private castAim: Skill['aim'] = 'now';
  private hold = new Spring(140, 19);
  private shells: { mesh: THREE.Mesh; age: number; from: boolean; v: THREE.Vector3; spin: THREE.Vector3 }[] = [];
  private nextShell = 0;

  constructor() {
    const mesh = (name: string) => new THREE.Mesh(part(name), this.mat);
    this.guns = WEAPONS.map((_, i) => { const g = { root: new THREE.Group(), mag: mesh(`gun${i}-mag`), slide: mesh(`gun${i}-slide`) }; g.root.add(mesh(`gun${i}-body`), g.mag, g.slide); return g; });
    this.left = new THREE.Mesh(part('arm0'), personMaterial(0, '#fff', true)); this.right = new THREE.Mesh(part('arm0'), this.left.material);
    this.left.rotation.order = this.right.rotation.order = 'YXZ';
    this.left.scale.x = -1;
    this.spark = new THREE.Mesh(new THREE.IcosahedronGeometry(0.014, 2), new THREE.MeshBasicMaterial());
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.halo.scale.setScalar(0.12); this.spark.add(this.halo);
    this.rig.add(this.spark);
    this.guns.forEach((g) => this.rig.add(g.root));
    this.rig.add(this.left, this.right);
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), new THREE.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flash.visible = false;
    this.rig.add(this.flash);
    this.scene.add(this.rig);
    const brass = new THREE.MeshStandardMaterial({ color: '#c9973f', metalness: 0.9, roughness: 0.3, emissive: '#3a2508' });
    const shell = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 8).rotateZ(Math.PI / 2);
    for (let i = 0; i < SHELLS; i++) {
      const mesh = new THREE.Mesh(shell, brass);
      mesh.visible = false; this.scene.add(mesh);
      this.shells.push({ mesh, age: 9, from: false, v: new THREE.Vector3(), spin: new THREE.Vector3() });
    }
    this.scene.add(new THREE.HemisphereLight('#fff4e0', '#5a4632', 2.2));
    this.rig.matrixAutoUpdate = true;
    // Hands and gun stand in the world's own directions, so the sun falls on them from where it really is.
    this.scene.rotation.order = 'YXZ';
  }

  fire(weapon: number): void {
    const p = [1, 1.25, 0.7, 2.1, 2.3][weapon];
    this.back.velocity += 1.5 * p; this.rise.velocity += 1.5 * p; this.roll.velocity += (Math.random() - 0.5) * 1.6;
    this.yawKick.velocity += (Math.random() - 0.5) * 1.2 * p;
    this.slideBack = 1; this.flashLeft = 0.035; this.inspecting = 0;
    this.flash.rotation.z = Math.random() * 7;
    this.flash.scale.setScalar([1, 0.7, 0.75, 1.3, 1.4][weapon] * (0.8 + Math.random() * 0.5));
    if (weapon !== 2 && weapon !== 4) this.eject(weapon === 3 ? 0.13 : 0);
    else this.ejectLater = weapon === 2 ? 0.32 : 0.55;
  }

  /** Look the gun over. Purely for show; anything else the hands do cancels it. */
  inspect(): void { if (this.inspecting <= 0) this.inspecting = INSPECT; }

  /** A skill leaves the hand: thrown, pushed out, swept along the ground, or pressed to the chest. */
  cast(skill: Skill): void {
    this.casting = CAST; this.castAim = skill.aim; this.inspecting = 0;
    this.tint(skill);
  }

  private tint(skill: Skill): void {
    const c = ORB[skill.kind] ?? '#fff';
    this.spark.material.color.set(c).lerp(WHITE, 0.6); this.halo.material.color.set(c);
  }
  land(speed: number): void { this.dip.velocity -= Math.min(1.2, speed * 0.16); this.landRoll.velocity += (Math.random() - 0.5) * 0.8; }

  private lowered(): number {
    if (this.casting <= 0) return 0;
    const c = 1 - this.casting / CAST;
    return curve(c, [[0, 1], [0.55, 1], [1, 0]]) * (this.castAim === 'now' ? 0.6 : 1);
  }

  private eject(delay: number): void {
    const c = this.shells[this.nextShell++ % SHELLS];
    c.age = -delay; c.from = true;
  }

  /** Match the sun and sky around the player, and the way they look. */
  light(map: GameMap, eye: THREE.Camera, dt: number): void {
    this.probe.update(map, eye.position.x, eye.position.y - 1.3, eye.position.z, dt);
    (this.mat.uniforms.probe.value as THREE.Vector2).set(this.probe.seen, this.probe.sky);
    this.left.material.uniforms.probe = this.mat.uniforms.probe;
    this.scene.quaternion.copy(eye.quaternion); this.camera.quaternion.copy(eye.quaternion);
  }

  /** `holding` is the skill in the off hand while it is being aimed, or null. */
  update(p: Player, turnX: number, turnY: number, dt: number, holding: Skill | null = null): void {
    if (this.worn !== p.agent) {
      this.worn = p.agent;
      (this.mat.uniforms.tint.value as THREE.Color[])[KIND.glow].set(GLOW[p.agent]);
      this.left.geometry = this.right.geometry = part(`arm${p.agent}`);
      this.left.material = this.right.material = this.skins[p.agent] ??= personMaterial(p.agent, '#fff', true);
    }
    const held = p.guns[p.slot], g = this.guns[held], w = WEAPONS[held], h = HOLDS[held];
    if (held !== this.held) { this.held = held; this.inspecting = 0; }
    this.guns.forEach((x) => { x.root.visible = x === g; });
    this.clock += dt;

    // Movement in the player's own frame: forward and sideways.
    const speed = Math.hypot(p.vx, p.vz), sy0 = Math.sin(p.yaw), cy0 = Math.cos(p.yaw);
    const side = p.vx * cy0 - p.vz * sy0;
    const ground = p.grounded ? Math.min(1.2, speed / MOVE.runSpeed) : 0;
    this.bob += speed * dt * (p.crouch > 0.5 ? 2.6 : 2.9);
    this.bobAmount += (ground - this.bobAmount) * Math.min(1, dt * 8);
    const per = dt > 0 ? 1 / dt : 0, lim = (v: number) => Math.max(-1.4, Math.min(1.4, v));
    // The gun trails behind the view when you turn, and swings back past centre a little.
    const sx = this.swayX.step(dt, lim(turnX * per * 0.16)), sy = this.swayY.step(dt, lim(turnY * per * 0.16));
    const lean = this.lean.step(dt, Math.max(-1, Math.min(1, side / MOVE.runSpeed)));
    const air = this.air.step(dt, p.grounded ? 0 : Math.max(-1, Math.min(1, p.vy / 6)));
    const crouch = this.low.step(dt, p.crouch);
    const back = this.back.step(dt), rise = this.rise.step(dt), roll = this.roll.step(dt), dip = this.dip.step(dt);
    const yk = this.yawKick.step(dt), lr = this.landRoll.step(dt);
    if (holding) this.tint(holding);
    // While a skill is being aimed the gun drops away and the off hand holds the skill up.
    const hold = this.hold.step(dt, holding ? 1 : 0), aside = Math.min(1, Math.max(0, hold) + this.lowered());

    // Drawing a gun: it comes up from below and to the right, turning into the hands, and settles.
    const e = w.equip > 0 ? 1 - p.equipping / w.equip : 1;
    const up = e >= 1 ? 1 : 1 + 2.4 * (e - 1) ** 3 + 1.4 * (e - 1) ** 2, down = 1 - up;
    const t = p.reloading > 0 ? 1 - p.reloading / w.reload : 0;
    const tilt = curve(t, [[0, 0], [0.12, 1], [0.66, 1], [0.8, 0.55], [1, 0]]);
    const jolt = curve(t, [[0.56, 0], [0.6, 1], [0.68, 0], [0.8, 0], [0.84, 0.8], [0.93, 0]]);

    // Inspect: turn the gun to show its side, tip the muzzle up, then bring it home.
    if (this.inspecting > 0 && (p.reloading > 0 || p.equipping > 0 || !p.alive)) this.inspecting = 0;
    this.inspecting = Math.max(0, this.inspecting - dt);
    const it = this.inspecting > 0 ? 1 - this.inspecting / INSPECT : 0;
    const show = curve(it, [[0, 0], [0.18, 1], [0.5, 1], [0.6, 0.2], [0.68, 0], [1, 0]]);
    const tip = curve(it, [[0, 0], [0.5, 0], [0.62, 1], [0.84, 1], [1, 0]]);

    // Small figure of eight while walking, smaller when walking quietly, nothing when still but breath.
    const bx = Math.sin(this.bob) * this.bobAmount, by = -Math.abs(Math.cos(this.bob)) * this.bobAmount;
    const breathe = Math.sin(this.clock * 1.7) * (1 - Math.min(1, this.bobAmount));
    const home = HOME[held];
    this.rig.position.set(
      home[0] + aside * 0.05 + sx * 0.035 + bx * 0.011 - tilt * 0.03 + down * 0.09 - lean * 0.012 - show * 0.02 - tip * 0.02,
      home[1] - aside * 0.2 - sy * 0.03 + by * 0.012 + breathe * 0.0025 + dip * 0.6 - air * 0.03 - down * 0.32 - crouch * 0.02 + tilt * 0.015 + jolt * 0.012 + show * 0.03 + tip * 0.02,
      home[2] + back * 0.9 + crouch * 0.02 + down * 0.08 + show * 0.06,
    );
    this.rig.rotation.set(
      rise * 1.1 - aside * 0.55 - down * 0.9 + tilt * 0.22 - sy * 0.12 + by * 0.02 + breathe * 0.006 - air * 0.06 + show * 0.12 + tip * 0.7,
      sx * 0.2 + yk + tilt * 0.12 + bx * 0.025 + down * 0.5 + show * 0.7 - tip * 0.2,
      roll - aside * 0.35 - sx * 0.16 - tilt * 0.5 + down * -0.7 - lean * 0.14 + bx * 0.02 + lr + show * 0.25 - tip * 0.4,
      'YXZ');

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
    // The off hand: holding a skill up while aiming it, then throwing, pushing, sweeping or clenching it.
    this.casting = Math.max(0, this.casting - dt);
    const c = this.casting > 0 ? 1 - this.casting / CAST : 0, k = Math.max(0, Math.min(1, hold));
    // Targets are in view space; the hand lives in the gun's space, so bring them across.
    this.rig.updateMatrix(); INV.copy(this.rig.matrix).invert();
    const L = (v: THREE.Vector3) => v.applyMatrix4(INV);
    HAND.copy(this.left.position);
    const orb = HOLD_AT.set(-0.16 + sx * 0.02 + bx * 0.006, -0.1 + by * 0.006 + breathe * 0.003 - sy * 0.015, -0.3);
    HAND.lerp(L(orb), k);
    let ox = k * 0.75, oz = -k * 0.35, glow = k;
    if (c > 0) {
      const aim = this.castAim;
      if (aim === 'throw') {
        // Cock back beside the head, whip forward and down.
        const cock = curve(c, [[0, 0], [0.28, 1], [0.38, 1], [0.5, 0]]), fling = curve(c, [[0.3, 0], [0.5, 1], [0.62, 1], [1, 0]]);
        HAND.lerp(L(V1.set(-0.2, 0.01, -0.3)), cock).lerp(L(V2.set(-0.07, -0.05, -0.56)), fling);
        ox += cock * -0.6 + fling * 0.5; oz += cock * 0.3 - fling * 0.2; glow = Math.max(glow * (1 - fling), c < 0.45 ? 1 : 0);
      } else if (aim === 'spot') {
        // Raise the open hand and push it out towards the spot.
        const push = curve(c, [[0, 0], [0.3, 1], [0.7, 1], [1, 0]]);
        HAND.lerp(L(V1.set(-0.13, -0.01 + push * 0.02, -0.46)), push);
        ox += push * 0.35; oz -= push * 0.15; glow = Math.max(glow * (1 - push), c < 0.35 ? 1.3 : 0);
      } else if (aim === 'wall') {
        // Sweep low across the floor from left to right.
        const sweep = curve(c, [[0, 0], [0.25, 1], [0.7, 1], [1, 0]]), across = curve(c, [[0.2, 0], [0.7, 1]]);
        HAND.lerp(L(V1.set(-0.22 + across * 0.2, -0.07, -0.46)), sweep);
        ox += sweep * 0.9; oz -= sweep * 0.6; glow = Math.max(glow * (1 - sweep), c < 0.5 ? 1 : 0);
      } else {
        // Pull a fist to the chest; the glow flares in it.
        const fist = curve(c, [[0, 0], [0.3, 1], [0.65, 1], [1, 0]]);
        HAND.lerp(L(V1.set(-0.12, -0.05, -0.36)), fist);
        ox += fist * 0.3; oz -= fist * 0.5; glow = Math.max(glow, curve(c, [[0.2, 0], [0.4, 1.6], [0.7, 0]]));
      }
    }
    this.left.position.copy(HAND);
    // Undo the gun's own turn so the hand keeps its pose while the gun drops away.
    const off = Math.min(1, k + (c > 0 ? 1 : 0));
    this.left.rotation.x += ox - this.rig.rotation.x * off; this.left.rotation.z += oz - this.rig.rotation.z * off; this.left.rotation.y -= this.rig.rotation.y * off;
    this.spark.visible = glow > 0.05;
    this.spark.position.copy(this.left.position).add(SPARK); this.spark.rotation.y += dt * 9; this.spark.rotation.x += dt * 5;
    this.spark.scale.setScalar(Math.max(0.01, glow * (1 + Math.sin(this.clock * 12) * 0.08)));

    this.flashLeft -= dt;
    this.flash.visible = this.flashLeft > 0;
    this.flash.position.copy(h.muzzle);

    if (this.ejectLater > 0 && (this.ejectLater -= dt) <= 0) this.eject(0);
    for (const c of this.shells) {
      c.age += dt;
      if (c.age < 0) continue;
      if (c.from) {
        c.from = false; c.age = 0;
        PORT.set(h.muzzle.x + 0.012, h.muzzle.y + 0.02, h.muzzle.z + 0.16 + (held === 1 ? -0.05 : 0));
        c.mesh.position.copy(PORT).applyEuler(this.rig.rotation).add(this.rig.position);
        c.v.set(0.9 + Math.random() * 0.5, 0.9 + Math.random() * 0.5, 0.2 + Math.random() * 0.3);
        c.spin.set(Math.random() * 30, Math.random() * 20, 15 + Math.random() * 20);
        c.mesh.rotation.set(0, Math.random(), 0);
      }
      c.mesh.visible = c.age < 0.7;
      if (!c.mesh.visible) continue;
      c.v.y -= 7 * dt;
      c.mesh.position.addScaledVector(c.v, dt);
      c.mesh.rotation.x += c.spin.x * dt; c.mesh.rotation.y += c.spin.y * dt; c.mesh.rotation.z += c.spin.z * dt;
    }
  }
}
const ORB: Record<string, string> = { dash: '#ff9a4a', flash: '#fff3d0', overdrive: '#ffb347', smoke: '#9c86ff', fire: '#ff7a35', eclipse: '#7f6bff', mend: '#7ff0b0', barrier: '#4fd0cb', revive: '#ffe08a', radar: '#59e0d8', shock: '#b69cff', sunfall: '#ffc861' };
const WHITE = new THREE.Color('#fff'), SHELLS = 10, INSPECT = 2.6, PORT = new THREE.Vector3();
/** The gun stays down for the first part of a cast, then comes back up. */
const CAST = 0.7, INV = new THREE.Matrix4(), HAND = new THREE.Vector3(), HOLD_AT = new THREE.Vector3(), V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), SPARK = new THREE.Vector3(0.035, 0.075, -0.03);
const MAG_HAND = new THREE.Vector3(), MAG_GRIP = new THREE.Vector3(-0.012, -0.055, 0), SLIDE_HAND = new THREE.Vector3();

/** Resting place of each gun, in WEAPONS order. */
const HOME = [[0.185, -0.175, -0.36], [0.15, -0.14, -0.42], [0.175, -0.16, -0.38], [0.185, -0.175, -0.37], [0.185, -0.18, -0.34]];

function haloTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,.75)'); r.addColorStop(0.5, 'rgba(255,255,255,.18)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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
