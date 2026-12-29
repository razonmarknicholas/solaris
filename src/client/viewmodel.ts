// The gun and hands in front of the camera. Purely cosmetic: it reads the simulation, never changes it.
import * as THREE from 'three';
import { MOVE, WEAPONS } from '../sim/rules.ts';
import { GLOW } from './palette.ts';
import type { GameMap } from '../sim/map.ts';
import type { Player } from '../sim/world.ts';
import type { Skill } from '../sim/agents.ts';
import { HOLDS, Hand, KIND, Probe, modelMaterial, part, personMaterial, pistolMaterial, pistolPart } from './models.ts';
import type { Fingers } from './models.ts';
import { Particles, RING, STAR, STREAK } from './particles.ts';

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
  /** Sparks and glows in front of the camera, in the same space as the hands. */
  readonly glow = new Particles(420);
  private items = new Map<string, THREE.Object3D>(); private kind = ''; private released = true;
  private hand = new THREE.Vector3(); private lastHand = new THREE.Vector3();
  /** How far the view itself rocks with a throw, for the main camera: pitch and roll. */
  readonly kick = { x: 0, z: 0 }; private kickX = new Spring(120, 14); private kickZ = new Spring(120, 14);
  private flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private back = new Spring(420, 26); private rise = new Spring(300, 20); private roll = new Spring(260, 18);
  private swayX = new Spring(160, 20); private swayY = new Spring(160, 20); private dip = new Spring(170, 17);
  private yawKick = new Spring(300, 22); private lean = new Spring(60, 12); private air = new Spring(90, 13); private low = new Spring(120, 18); private landRoll = new Spring(140, 12);
  private slideBack = 0; private flashLeft = 0; private bob = 0; private bobAmount = 0; private clock = 0; private held = -1;
  private ult = false; private swapFrom = -1;
  private hands: Hand[][] = []; private fingersL: Fingers = [1, 1, 1, 1, 1]; private fingersR: Fingers = [1, 1, 1, 1, 1];
  private inspecting = 0; private ejectLater = 0; private castAim: Skill['aim'] = 'now';
  private hold = new Spring(140, 19);
  private shells: { mesh: THREE.Mesh; age: number; from: boolean; v: THREE.Vector3; spin: THREE.Vector3 }[] = [];
  private nextShell = 0;

  constructor() {
    const mesh = (name: string) => new THREE.Mesh(part(name), this.mat);
    this.guns = WEAPONS.map((_, i) => { const g = { root: new THREE.Group(), mag: mesh(`gun${i}-mag`), slide: mesh(`gun${i}-slide`) }; g.root.add(mesh(`gun${i}-body`), g.mag, g.slide); return g; });
    // The pistol has its own painted model: frame, slide with its hammer, magazine and trigger as separate pieces.
    if (pistolPart('frame')) {
      const look = pistolMaterial(this.mat.uniforms.probe as { value: THREE.Vector2 }), piece = (n: string) => new THREE.Mesh(pistolPart(n)!, look);
      const g = this.guns[1]; g.root.clear(); g.slide = new THREE.Group(); g.mag = new THREE.Group();
      g.slide.add(piece('slide'), piece('hammer')); g.mag.add(piece('magazine'));
      g.root.add(piece('frame'), piece('barrel'), piece('trigger'), g.slide, g.mag);
    }
    this.left = new THREE.Mesh(part('arm0'), personMaterial(0, '#fff', true)); this.right = new THREE.Mesh(part('arm0'), this.left.material);
    this.left.rotation.order = this.right.rotation.order = 'YXZ';
    this.left.scale.x = -1;
    this.spark = new THREE.Mesh(new THREE.IcosahedronGeometry(0.014, 2), new THREE.MeshBasicMaterial());
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.halo.scale.setScalar(0.17); this.spark.add(this.halo);
    this.spark.material.visible = false; // the held model and its glow are drawn instead
    this.rig.add(this.spark);
    this.scene.add(this.glow.mesh);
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
  cast(skill: Skill, ult = false): void {
    this.ult = ult;
    this.casting = CAST; this.castAim = skill.aim; this.inspecting = 0; this.released = false; this.show(skill.kind);
    if (skill.aim === 'throw') { this.kickX.velocity += 1.2; this.kickZ.velocity -= 1.6; }
    else if (skill.aim === 'spot') this.kickX.velocity -= 0.8;
    else if (skill.aim === 'now') this.kickX.velocity += 0.9;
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
    return curve(c, [[0, 1], [0.62, 1], [1, 0]]);
  }

  private eject(delay: number): void {
    const c = this.shells[this.nextShell++ % SHELLS];
    c.age = -delay; c.from = true;
  }

  /** The thing in the hand for each skill, built the first time it is needed. */
  private show(kind: string): void {
    if (this.kind === kind) return;
    this.kind = kind;
    for (const [k, o] of this.items) o.visible = k === kind;
    if (!this.items.has(kind)) { const o = item(kind); this.items.set(kind, o); this.spark.add(o); }
    this.items.get(kind)!.visible = true;
  }

  private spin(dt: number): void {
    const o = this.items.get(this.kind);
    if (!o) return;
    o.rotation.y += dt * (this.kind === 'shock' ? 7 : 2.5);
    if (this.kind === 'flash' || this.kind === 'sunfall') o.rotation.z += dt * 1.5;
    o.children.forEach((ch, i) => { if (ch.userData.orbit) { ch.rotation.x += dt * (2 + i); ch.rotation.z += dt * (1.3 + i * 0.7); } });
  }

  /** Sparks around the held skill, so you can tell what is in your hand. */
  private aura(dt: number, glow: number): void {
    const g = this.glow, h = this.hand, c = ORB[this.kind] ?? '#fff', rate = (n: number) => Math.random() < n * dt;
    const r = () => (Math.random() - 0.5) * 0.06;
    if (rate(40 * glow)) g.emit({ x: h.x + r(), y: h.y + r(), z: h.z + r(), vx: r() * 4, vy: 0.08 + Math.random() * 0.1, vz: r() * 4, life: 0.5, size: 0.012, grow: 0.3, color: c, drag: 1 });
    if (this.kind === 'fire' && rate(30)) g.emit({ x: h.x + r() * 0.6, y: h.y + 0.02, z: h.z + r() * 0.6, vy: 0.22, life: 0.4, size: 0.03, grow: 0.2, color: '#ff8a2a' });
    if (this.kind === 'shock' && rate(25)) g.emit({ x: h.x + r(), y: h.y + r(), z: h.z + r(), life: 0.08, size: 0.05, color: '#d8ccff', shape: STAR, spin: 20 });
    if (this.kind === 'sunfall' && rate(25)) g.emit({ x: h.x + r() * 0.8, y: h.y, z: h.z + r() * 0.8, vy: 0.35, life: 0.45, size: 0.04, color: '#ffd27a', shape: STREAK });
    if (this.kind === 'radar' && rate(2.5)) g.emit({ x: h.x, y: h.y, z: h.z, life: 0.6, size: 0.04, grow: 3, color: '#59e0d8', shape: RING });
    if (this.kind === 'smoke' && rate(14)) g.emit({ x: h.x + r(), y: h.y + r(), z: h.z + r(), vy: 0.05, life: 0.9, size: 0.035, grow: 2.2, color: '#8a74d8', alpha: 0.5 });
    if (this.kind === 'barrier' && rate(14)) g.emit({ x: h.x + r(), y: h.y + r(), z: h.z + r(), vy: 0.1, life: 0.5, size: 0.02, color: '#9ff5ee', shape: STAR });
  }

  /** The moment the skill leaves the hand: a flare, sparks, and streaks in the direction it goes. */
  private release(): void {
    const g = this.glow, h = this.hand, c = ORB[this.kind] ?? '#fff';
    g.emit({ x: h.x, y: h.y, z: h.z, life: 0.22, size: 0.16, grow: 2.2, color: c, shape: STAR, spin: 4 });
    g.emit({ x: h.x, y: h.y, z: h.z, life: 0.3, size: 0.12, grow: 2.5, color: '#fff', alpha: 0.5 });
    const ahead = this.castAim === 'throw' || this.castAim === 'spot' ? -1.6 : 0;
    for (let i = 0; i < 26; i++) {
      const vx = (Math.random() - 0.5) * 1.2, vy = (Math.random() - 0.3) * 1.2, vz = (Math.random() - 0.5) * 1.2 + ahead;
      g.emit({ x: h.x, y: h.y, z: h.z, vx, vy, vz, life: 0.35 + Math.random() * 0.2, size: 0.012 + Math.random() * 0.012, grow: 0.3, color: c, drag: 3 });
    }
    if (ahead) for (let i = 0; i < 6; i++) g.emit({ x: h.x + (Math.random() - 0.5) * 0.04, y: h.y + (Math.random() - 0.5) * 0.04, z: h.z, vz: -3 - Math.random() * 2, life: 0.2, size: 0.09, color: c, alpha: 0.8, shape: STREAK, drag: 2 });
    if (this.castAim === 'now') g.emit({ x: h.x, y: h.y, z: h.z, life: 0.45, size: 0.1, grow: 4, color: c, shape: RING });
    if (this.castAim === 'wall') for (let i = 0; i < 20; i++) g.emit({ x: h.x + (Math.random() - 0.5) * 0.3, y: h.y - 0.05, z: h.z - 0.1, vx: 0.6 + Math.random() * 0.5, vy: Math.random() * 0.3, vz: -0.4, life: 0.5, size: 0.02, color: '#9ff5ee', drag: 2 });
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
      const hands = this.hands[p.agent] ??= [new Hand(p.agent), new Hand(p.agent)];
      this.left.geometry = hands[0].geometry; this.right.geometry = hands[1].geometry;
      this.left.material = this.right.material = this.skins[p.agent] ??= personMaterial(p.agent, '#fff', true);
    }
    let held = p.guns[p.slot];
    const w = WEAPONS[held];
    if (held !== this.held) { this.swapFrom = this.held; this.held = held; this.inspecting = 0; }
    // Switching guns: the old one drops out of sight first, then the new one comes up.
    const e0 = w.equip > 0 && p.equipping > 0 ? 1 - p.equipping / w.equip : 1;
    const dropping = this.swapFrom >= 0 && e0 < SWAP;
    if (e0 >= SWAP || p.equipping <= 0) this.swapFrom = -1;
    if (dropping) held = this.swapFrom;
    const g = this.guns[held], h = HOLDS[held];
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
    const e = dropping ? 0 : this.swapFrom >= 0 || e0 < 1 ? Math.min(1, (e0 - SWAP) / (1 - SWAP)) : 1;
    const up = e >= 1 ? 1 : e <= 0 ? 0 : 1 + 2.4 * (e - 1) ** 3 + 1.4 * (e - 1) ** 2;
    const down = dropping ? (e0 / SWAP) ** 2 : 1 - up;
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
      home[0] + aside * 0.12 + sx * 0.035 + bx * 0.011 - tilt * 0.03 + down * 0.09 - lean * 0.012 - show * 0.02 - tip * 0.02,
      home[1] - aside * 0.42 - sy * 0.03 + by * 0.012 + breathe * 0.0025 + dip * 0.6 - air * 0.03 - down * 0.32 - crouch * 0.02 + tilt * 0.015 + jolt * 0.012 + show * 0.03 + tip * 0.02,
      home[2] + back * 0.9 + crouch * 0.02 + down * 0.08 + show * 0.06,
    );
    this.rig.rotation.set(
      rise * 1.1 - aside * 0.9 - down * 0.9 + tilt * 0.22 - sy * 0.12 + by * 0.02 + breathe * 0.006 - air * 0.06 + show * 0.12 + tip * 0.7,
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
    const c = this.casting > 0 ? 1 - this.casting / CAST : 0;
    // A quick cast with nothing held first still brings the hand up into view before it moves.
    const k = Math.max(0, Math.min(1, Math.max(hold, curve(c, [[0, 0], [0.14, 1], [0.8, 1], [1, 0]]))));
    // Targets are in view space; the hand lives in the gun's space, so bring them across.
    this.rig.updateMatrix(); INV.copy(this.rig.matrix).invert();
    const L = (v: THREE.Vector3) => v.applyMatrix4(INV);
    HAND.copy(this.left.position);
    const orb = HOLD_AT.set(-0.11 + sx * 0.025 + bx * 0.008, -0.12 + by * 0.008 + breathe * 0.004 - sy * 0.02, -0.27);
    HAND.lerp(L(orb), k);
    // Palm turned up and a little in, so the skill floats above it.
    let ox = k * 0.75, oz = -k * 0.35, glow = k;
    if (c > 0) {
      const aim = this.castAim;
      if (aim === 'throw') {
        // Cock back beside the head, whip forward and down.
        const cock = curve(c, [[0, 0], [0.3, 1], [0.4, 1], [0.48, 0]]), fling = curve(c, [[0.34, 0], [0.48, 1], [0.66, 1], [1, 0]]);
        HAND.lerp(L(V1.set(-0.17, -0.025, -0.26)), cock).lerp(L(V2.set(-0.02, -0.03, -0.55)), fling);
        ox += cock * -0.7 + fling * 0.45; oz += cock * 0.45 - fling * 0.2; glow = Math.max(glow * (1 - fling), c < 0.45 ? 1 : 0);
      } else if (aim === 'spot') {
        // Raise the open hand and push it out towards the spot.
        const push = curve(c, [[0, 0], [0.3, 1], [0.7, 1], [1, 0]]);
        HAND.lerp(L(V1.set(-0.08, 0.0 + push * 0.02, -0.46)), push);
        ox += push * 0.35; oz -= push * 0.15; glow = Math.max(glow * (1 - push), c < 0.35 ? 1.3 : 0);
      } else if (aim === 'wall') {
        // Sweep low across the floor from left to right.
        const sweep = curve(c, [[0, 0], [0.25, 1], [0.7, 1], [1, 0]]), across = curve(c, [[0.2, 0], [0.7, 1]]);
        HAND.lerp(L(V1.set(-0.22 + across * 0.2, -0.07, -0.46)), sweep);
        ox += sweep * 0.9; oz -= sweep * 0.6; glow = Math.max(glow * (1 - sweep), c < 0.5 ? 1 : 0);
      } else {
        // Pull a fist to the chest; the glow flares in it.
        const fist = curve(c, [[0, 0], [0.3, 1], [0.65, 1], [1, 0]]);
        HAND.lerp(L(V1.set(this.ult ? -0.09 : -0.1, -0.08, -0.33)), fist);
        ox += fist * 0.6; oz -= fist * 0.5; glow = Math.max(glow, curve(c, [[0.2, 0], [0.4, 1.6], [0.7, 0]]));
      }
    }
    this.left.position.copy(HAND);
    // Ultimate: the gun hand joins in, both palms cupped around the glow.
    if (this.ult && c > 0) {
      const both = curve(c, [[0, 0], [0.25, 1], [0.7, 1], [1, 0]]);
      this.right.position.lerp(L(V1.set(0.09, -0.09, -0.33)), both);
      this.right.rotation.set(both * 0.6 - this.rig.rotation.x * both, -this.rig.rotation.y * both, both * 0.5 - this.rig.rotation.z * both);
    } else this.right.rotation.set(0, 0, 0);
    this.right.visible = true;
    // Fingers. The gun hand holds the grip with the trigger finger lighter; the other hand holds the front of the gun,
    // cups a skill, opens wide as it lets go, lies flat to sweep, or closes into a fist.
    const both = this.ult && c > 0 ? curve(c, [[0, 0], [0.25, 1], [0.7, 1], [1, 0]]) : 0;
    const wantR: Fingers = both > 0 ? mixF(GRIP_R, CUP, both) : GRIP_R;
    let wantL: Fingers = mixF(toMag > 0.5 || toSlide > 0.5 ? PINCH : SUPPORT, CUP, k);
    if (c > 0) {
      const at = { throw: 0.45, spot: 0.32, wall: 0.4, now: 0.38 }[this.castAim];
      const pose = this.castAim === 'now' ? (this.ult ? CUP : FIST) : this.castAim === 'wall' ? FLAT : c < at ? (this.castAim === 'throw' ? CLUTCH : CUP) : SPREAD;
      wantL = mixF(wantL, pose, curve(c, [[0, 0], [0.12, 1], [0.85, 1], [1, 0]]));
    }
    const rate = Math.min(1, dt * 22);
    for (let i = 0; i < 5; i++) { this.fingersL[i] += (wantL[i] - this.fingersL[i]) * rate; this.fingersR[i] += (wantR[i] - this.fingersR[i]) * rate; }
    const hands = this.hands[p.agent];
    if (hands) { hands[0].pose(this.fingersL); hands[1].pose(this.fingersR); }
    // Undo the gun's own turn so the hand keeps its pose while the gun drops away.
    const off = Math.min(1, k + (c > 0 ? 1 : 0));
    this.left.rotation.x += ox - this.rig.rotation.x * off; this.left.rotation.z += oz - this.rig.rotation.z * off; this.left.rotation.y -= this.rig.rotation.y * off;
    this.spark.visible = glow > 0.05 && !(this.released && c > 0 && this.castAim !== 'now');
    // The skill floats just above the palm, measured in the camera's space so it stays put while the gun moves.
    this.spark.position.copy(L(V1.copy(this.left.position).applyMatrix4(this.rig.matrix).add(SPARK)));
    this.spark.scale.setScalar(Math.max(0.01, Math.min(1.3, glow) * (1 + Math.sin(this.clock * 12) * 0.05)));
    this.spin(dt);
    // Where the hand is, in the camera's space, for the sparks.
    this.rig.updateMatrix();
    this.lastHand.copy(this.hand); this.hand.copy(this.spark.position).applyMatrix4(this.rig.matrix);
    if (this.spark.visible) this.aura(dt, glow);
    const at = { throw: 0.45, spot: 0.32, wall: 0.4, now: 0.38 }[this.castAim];
    if (c > at && !this.released) { this.released = true; this.release(); }
    this.kick.x = this.kickX.step(dt) * 0.02; this.kick.z = this.kickZ.step(dt) * 0.02;
    this.glow.update(dt);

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
/** Finger poses, thumb first. 1 is the grip the hand was sculpted around. */
const GRIP_R: Fingers = [1, 0.72, 1.05, 1.08, 1.1], SUPPORT: Fingers = [0.8, 0.85, 0.9, 0.95, 1], PINCH: Fingers = [0.7, 0.75, 0.85, 1, 1.1];
const CUP: Fingers = [0.2, 0.35, 0.4, 0.45, 0.5], SPREAD: Fingers = [-0.15, -0.1, -0.08, -0.05, 0], FLAT: Fingers = [0.05, 0.05, 0.05, 0.08, 0.1];
const FIST: Fingers = [1.05, 1.25, 1.25, 1.25, 1.25], CLUTCH: Fingers = [0.6, 0.75, 0.8, 0.85, 0.9];
const mixF = (a: Fingers, b: Fingers, k: number): Fingers => a.map((x, i) => x + (b[i] - x) * k) as Fingers;
const ORB: Record<string, string> = { dash: '#ff9a4a', flash: '#fff3d0', overdrive: '#ffb347', smoke: '#9c86ff', fire: '#ff7a35', eclipse: '#7f6bff', mend: '#7ff0b0', barrier: '#4fd0cb', revive: '#ffe08a', radar: '#59e0d8', shock: '#b69cff', sunfall: '#ffc861' };
const WHITE = new THREE.Color('#fff'), SHELLS = 10, INSPECT = 2.6, PORT = new THREE.Vector3();
/** The gun stays down for the first part of a cast, then comes back up. */
const SWAP = 0.3, CAST = 0.75, INV = new THREE.Matrix4(), HAND = new THREE.Vector3(), HOLD_AT = new THREE.Vector3(), V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), SPARK = new THREE.Vector3(0.025, 0.075, -0.035);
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

/** A small model of each skill, held in the palm. Everything glows; nothing needs light. */
function item(kind: string): THREE.Object3D {
  const g = new THREE.Group(), c = ORB[kind] ?? '#fff';
  const lit = (color: string, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, blending: opacity < 1 ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: opacity >= 1 });
  const ring = (r: number, color: string, o = 0.9) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.07, 6, 32), lit(color, o)); m.userData.orbit = true; return m; };
  const dark = new THREE.MeshStandardMaterial({ color: '#2a2a33', metalness: 0.7, roughness: 0.35 });
  switch (kind) {
    case 'flash': {
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.016, 2), lit('#fffaf0'));
      const spikes = new THREE.Mesh(new THREE.OctahedronGeometry(0.03, 0), lit('#ffe6a8', 0.6)); spikes.scale.set(1, 0.25, 1);
      g.add(core, spikes, ring(0.026, '#fff3d0', 0.7));
      break;
    }
    case 'fire': {
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.05, 12), dark);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0165, 0.012, 12), lit('#ff7a35'));
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), lit('#ffd090'));
      cap.position.y = 0.028; g.add(can, band, cap); g.rotation.z = 0.5;
      break;
    }
    case 'radar': {
      const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.012, 20), dark);
      const eye = new THREE.Mesh(new THREE.CircleGeometry(0.012, 20).rotateX(-Math.PI / 2), lit('#59e0d8')); eye.position.y = 0.0065;
      g.add(puck, eye, ring(0.03, '#59e0d8', 0.6));
      break;
    }
    case 'shock': {
      g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.017, 1), lit('#cbb8ff')), ring(0.024, '#b69cff'), ring(0.028, '#e0d4ff', 0.6));
      break;
    }
    case 'smoke': {
      g.add(new THREE.Mesh(new THREE.SphereGeometry(0.02, 16, 12), lit('#6a54d0')), new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), lit('#9c86ff', 0.35)), ring(0.03, '#cfc2ff', 0.7));
      break;
    }
    case 'sunfall': {
      const sun = new THREE.Mesh(new THREE.IcosahedronGeometry(0.015, 2), lit('#fff0c0'));
      g.add(sun, ring(0.025, '#ffc861'), ring(0.032, '#ffb347', 0.5));
      break;
    }
    case 'barrier': {
      const tile = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.006, 6), lit('#4fd0cb'));
      const edge = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.003, 6), lit('#bffaf5', 0.6));
      tile.rotation.x = edge.rotation.x = 1.2; g.add(tile, edge);
      break;
    }
    default:
      g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.014, 2), lit(c)));
  }
  g.scale.setScalar(1.6);
  return g;
}
