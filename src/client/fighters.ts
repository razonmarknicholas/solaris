// The ten players of a match as seen from outside. Head and torso follow the hitboxes, crouch included.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BODY, WEAPONS } from '../sim/rules.ts';
import { AGENTS } from '../sim/agents.ts';
import { cellAt } from '../sim/map.ts';
import type { World } from '../sim/world.ts';
import { blob } from './targets.ts';
import { gunGeometry } from './viewmodel.ts';

/** One geometry per weapon, shared by every hand and every dropped gun for as long as the page lives. */
const gunShapes = WEAPONS.map((_, i) => gunGeometry(i));

const INK = '#20343a', BONE = '#f0e6d4';
const HIP = 0.74;

function paint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = out.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  out.deleteAttribute('uv');
  return out;
}
const ball = (rx: number, ry: number, rz: number, x: number, y: number, z: number, c: string) =>
  paint(new THREE.SphereGeometry(1, 18, 12).scale(rx, ry, rz).translate(x, y, z), c);
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: string) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
function limb(a: [number, number, number], b: [number, number, number], r: number, c: string): THREE.BufferGeometry {
  const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p);
  const g = new THREE.CapsuleGeometry(r, d.length(), 4, 10);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return paint(g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), c);
}

/** Origin at the hip; faces -z. */
function torso(team: string): THREE.BufferGeometry {
  return mergeGeometries([
    ball(0.17, 0.11, 0.13, 0, 0.02, 0, INK),
    ball(0.21, 0.27, 0.145, 0, 0.27, 0, BONE),
    ball(0.225, 0.15, 0.165, 0, 0.34, -0.005, team),
    box(0.24, 0.2, 0.08, 0, 0.3, 0.16, INK),
    limb([0.215, 0.4, 0], [0.2, 0.2, -0.13], 0.05, team), limb([0.2, 0.2, -0.13], [0.07, 0.25, -0.3], 0.042, BONE),
    limb([-0.215, 0.4, 0], [-0.17, 0.22, -0.2], 0.05, team), limb([-0.17, 0.22, -0.2], [0.03, 0.27, -0.46], 0.042, BONE),
  ])!;
}
/** Origin at the head centre, the same sphere the bullets test. */
function head(team: string, agent: number): THREE.BufferGeometry {
  const r = BODY.headRadius;
  return mergeGeometries([
    // The head is all team colour: pale heads vanish against pale stone.
    ball(r * 0.9, r * 0.98, r * 0.96, 0, 0, 0, team),
    ball(r * 0.8, r * 0.36, r * 0.4, 0, 0.012, -r * 0.62, INK),
    paint(new THREE.TorusGeometry(r * 0.93, 0.022, 8, 24).rotateY(Math.PI / 2).scale(1, 1.03, 1.0), BONE),
    limb([0, -r * 0.8, 0], [0, -r * 1.25, 0.01], 0.055, INK),
    ...crest(agent, r),
  ])!;
}
/** Thin pieces only: nothing here is part of the hitbox, so nothing should look like a bigger head. */
function crest(agent: number, r: number): THREE.BufferGeometry[] {
  switch (agent) {
    case 0: return [-1, 1].map((s) => paint(new THREE.ConeGeometry(0.035, 0.26, 8).rotateX(1.15).translate(s * r * 0.75, r * 0.55, r * 0.75), BONE)); // swept fins
    case 1: return [paint(new THREE.TorusGeometry(r * 1.12, 0.014, 6, 28).translate(0, r * 0.25, r * 0.55), INK)]; // eclipse ring behind the head
    case 2: return [ball(0.05, 0.05, 0.05, 0, r * 1.12, 0, BONE), paint(new THREE.CylinderGeometry(0.075, 0.1, 0.035, 12).translate(0, r * 0.93, 0), INK)]; // lamp
    default: return [paint(new THREE.CylinderGeometry(0.008, 0.013, 0.34, 6).translate(r * 0.8, r * 0.95, 0.05), INK), ball(0.022, 0.022, 0.022, r * 0.8, r * 1.8, 0.05, BONE)]; // antenna
  }
}
function leg(): THREE.BufferGeometry {
  return mergeGeometries([limb([0, 0, 0], [0, -0.36, -0.03], 0.075, INK), limb([0, -0.36, -0.03], [0, -0.64, 0.01], 0.058, INK), box(0.11, 0.09, 0.23, 0, -HIP + 0.045, -0.035, BONE)])!;
}

type Lit = THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
interface Fighter { root: THREE.Group; gun: Lit; torso: Lit; head: Lit; legs: Lit[]; shadow: THREE.Mesh; mark: THREE.Sprite; flash: number; dead: number; axis: THREE.Vector3; stride: number; alive: boolean }

export interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }

export class Fighters {
  readonly group = new THREE.Group();
  private list = new Map<number, Fighter>();

  constructor(world: World, myTeam: number) {
    // Colour means friend or foe to whoever is looking: teal is yours, orange is theirs.
    const teams = ['#1f9195', '#ea5530'].map((c) => ({ torso: torso(c), heads: AGENTS.map((_, i) => head(c, i)) }));
    const legs = leg(), disc = new THREE.CircleGeometry(0.42, 20).rotateX(-Math.PI / 2);
    const shade = new THREE.MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false });
    const mark = new THREE.SpriteMaterial({ map: arrow(), depthTest: false, transparent: true, sizeAttenuation: false });
    for (const p of world.players) {
      if (p.kind === 'human') continue;
      const set = teams[p.team === myTeam ? 0 : 1];
      const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0 });
      const f: Fighter = {
        root: new THREE.Group(), torso: new THREE.Mesh(set.torso, mat), head: new THREE.Mesh(set.heads[p.agent], mat), gun: new THREE.Mesh(gunShapes[1], mat),
        legs: [new THREE.Mesh(legs, mat), new THREE.Mesh(legs, mat)], shadow: new THREE.Mesh(disc, shade), mark: new THREE.Sprite(mark),
        flash: 0, dead: 0, axis: new THREE.Vector3(1, 0, 0), stride: 0, alive: true,
      };
      f.mark.scale.setScalar(0.026);
      f.mark.visible = p.team === myTeam;
      f.root.rotation.order = 'YXZ';
      f.gun.position.set(0.07, 0.28, -0.24);
      f.torso.add(f.gun);
      f.root.add(f.torso, f.head, ...f.legs);
      this.group.add(f.root, f.shadow, f.mark);
      this.list.set(p.id, f);
    }
  }

  hit(id: number, dx: number, dz: number): void {
    const f = this.list.get(id);
    if (f) { f.flash = 1; f.axis.set(dz, 0, -dx).normalize(); }
  }

  /** `hide` is the player whose eyes the camera is using. */
  update(world: World, poses: readonly Pose[], myTeam: number, hide: number, dt: number): void {
    for (const p of world.players) {
      const f = this.list.get(p.id);
      if (!f) continue;
      const pose = poses[p.id];
      if (p.alive) f.dead = 0; else f.dead += dt;
      f.flash = Math.max(0, f.flash - dt * 9);
      f.torso.material.emissiveIntensity = f.flash * 0.5;
      const shrink = Math.max(0, 1 - Math.max(0, f.dead - 2.2) / 0.4);
      // Teammates can overlap, so do not draw one that the camera is inside of.
      const inside = Math.hypot(pose.x - poses[hide].x, pose.z - poses[hide].z) < 0.6;
      f.root.visible = !inside && shrink > 0.01;
      f.shadow.visible = f.root.visible;
      f.mark.visible = p.alive && p.team === myTeam && p.id !== hide;

      if (p.alive) f.gun.geometry = gunShapes[p.guns[p.slot]];
      f.gun.visible = p.alive; // the dead leave theirs on the ground

      const drop = (BODY.eyeStand - BODY.eyeCrouch) * p.crouch, hip = HIP - drop;
      const vx = p.vx * Math.cos(pose.yaw) - p.vz * Math.sin(pose.yaw), fwd = -p.vx * Math.sin(pose.yaw) - p.vz * Math.cos(pose.yaw);
      const speed = p.alive ? Math.hypot(vx, fwd) : 0;
      f.stride += speed * dt * 3.3;
      f.torso.position.y = hip; f.torso.rotation.x = p.alive ? pose.pitch * 0.45 : 0;
      f.head.position.y = BODY.eyeStand + BODY.headAboveEye - drop; f.head.rotation.x = p.alive ? pose.pitch * 0.7 : 0.3;
      f.legs.forEach((l, i) => {
        const swing = Math.sin(f.stride + i * Math.PI) * Math.min(1, speed / 3) * 0.6;
        l.position.set(i ? 0.09 : -0.09, hip, 0);
        l.scale.y = hip / HIP;
        l.rotation.x = -swing * Math.sign(fwd || 1) * Math.min(1, Math.abs(fwd) / 1.5);
        l.rotation.z = swing * Math.min(1, Math.abs(vx) / 3) * 0.6;
      });
      f.root.position.set(pose.x, pose.y, pose.z);
      f.root.scale.setScalar(Math.max(0.001, shrink));
      f.root.rotation.set(0, pose.yaw, 0);
      if (f.dead > 0) {
        const fall = Math.min(1, f.dead / 0.42) ** 2 * 1.5;
        f.root.quaternion.premultiply(TIP.setFromAxisAngle(f.axis, fall));
        f.root.position.y += 0.14 * Math.min(1, f.dead / 0.42);
      }
      f.shadow.position.set(pose.x, pose.y + 0.012, pose.z);
      f.mark.position.set(pose.x, pose.y + 2.05 - drop, pose.z);
    }
  }
}
const floorAt = (world: World, x: number, z: number): number => world.map.heights[cellAt(world.map, x, z)];

/** Guns waiting on the ground to be picked up. */
export class GroundGuns {
  readonly group = new THREE.Group();
  private pool: THREE.Mesh[] = [];
  private mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ff9a6a', emissiveIntensity: 0.12 });

  update(world: World): void {
    const drops = world.match?.drops ?? [];
    while (this.pool.length < drops.length) {
      const m = new THREE.Mesh(gunShapes[0], this.mat);
      m.rotation.order = 'YXZ';
      this.pool.push(m); this.group.add(m);
    }
    this.pool.forEach((m, i) => {
      const d = drops[i];
      m.visible = !!d;
      if (!d) return;
      m.geometry = gunShapes[d.weapon];
      m.position.set(d.x, floorAt(world, d.x, d.z) + 0.04, d.z);
      m.rotation.set(0, d.x * 7 + d.z * 3, Math.PI / 2);
    });
  }
}
const TIP = new THREE.Quaternion();

function arrow(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.beginPath(); g.moveTo(8, 14); g.lineTo(56, 14); g.lineTo(32, 50); g.closePath();
  g.fillStyle = '#35c6c4'; g.fill(); g.lineWidth = 5; g.strokeStyle = '#0f2a2f'; g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The flare: a small beacon that pulses faster as its fuse runs down. */
export class Flare {
  readonly group = new THREE.Group();
  private ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private beam: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private untilBeep = 0; private pulse = 0;

  constructor() {
    const body = new THREE.Mesh(mergeGeometries([
      paint(new THREE.CylinderGeometry(0.17, 0.21, 0.1, 16).translate(0, 0.05, 0), INK),
      paint(new THREE.CylinderGeometry(0.09, 0.13, 0.16, 16).translate(0, 0.18, 0), BONE),
      paint(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 16).translate(0, 0.27, 0), INK),
    ])!, new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 10, 28).translate(0, 0.38, 0), new THREE.MeshBasicMaterial({ color: '#ff6a3c' }));
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 9, 10, 1, true).translate(0, 4.7, 0), new THREE.MeshBasicMaterial({ color: '#ff8a55', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.group.add(body, this.ring, this.beam);
  }

  /** Returns true when it should beep. */
  update(world: World, dt: number): boolean {
    const m = world.match, f = m?.flare;
    this.group.visible = !!f && f.state !== 'carried' && f.state !== 'exploded';
    if (!m || !f || !this.group.visible) return false;
    this.group.position.set(f.x, floorAt(world, f.x, f.z), f.z);
    this.pulse = Math.max(0, this.pulse - dt * 4);
    const live = f.state === 'planted';
    this.beam.visible = live;
    this.beam.material.opacity = 0.18 + this.pulse * 0.5;
    this.ring.material.color.set(f.state === 'defused' ? '#58d0c8' : '#ff6a3c').lerp(WHITE, this.pulse);
    this.ring.rotation.y += dt * 2;
    if (!live) return false;
    this.untilBeep -= dt;
    if (this.untilBeep > 0) return false;
    this.untilBeep = Math.max(0.12, Math.min(1, m.timeLeft / 32));
    this.pulse = 1;
    return true;
  }
}
const WHITE = new THREE.Color('#fff');
