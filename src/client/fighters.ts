// The other players of a match, the guns on the ground and the flare.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BODY, WEAPONS } from '../sim/rules.ts';
import { Body } from './body.ts';
import { cellAt } from '../sim/map.ts';
import type { World } from '../sim/world.ts';
import { blob } from './targets.ts';
import { gunGeometry } from './viewmodel.ts';

/** One geometry per weapon, shared by every hand and every dropped gun for as long as the page lives. */
const gunShapes = WEAPONS.map((_, i) => gunGeometry(i));

const INK = '#20343a', BONE = '#f0e6d4';

function paint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = out.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  out.deleteAttribute('uv');
  return out;
}

export interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }

interface Fighter { body: Body; shadow: THREE.Mesh; mark: THREE.Sprite }

export class Fighters {
  readonly group = new THREE.Group();
  private list = new Map<number, Fighter>();

  constructor(world: World, myTeam: number) {
    const disc = new THREE.CircleGeometry(0.42, 20).rotateX(-Math.PI / 2);
    const shade = new THREE.MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false });
    const mark = new THREE.SpriteMaterial({ map: arrow(), depthTest: false, transparent: true, sizeAttenuation: false });
    for (const p of world.players) {
      if (p.kind === 'human') continue;
      // Colour means friend or foe to whoever is looking: teal is yours, orange is theirs.
      const f: Fighter = { body: new Body(p.team === myTeam ? 0 : 1, p.agent), shadow: new THREE.Mesh(disc, shade), mark: new THREE.Sprite(mark) };
      f.mark.scale.setScalar(0.026);
      this.group.add(f.body.group, f.shadow, f.mark);
      this.list.set(p.id, f);
    }
  }

  /** Suits and guns are shared and stay; only what belongs to these players goes. */
  dispose(): void {
    const [any] = this.list.values();
    if (any) { any.shadow.geometry.dispose(); const m = any.shadow.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); any.mark.material.map?.dispose(); any.mark.material.dispose(); }
    for (const f of this.list.values()) f.body.dispose();
  }

  hit(id: number, dx: number, dz: number, killed: boolean): void { this.list.get(id)?.body.hit(dx, dz, killed); }
  fire(id: number, weapon: number): void { this.list.get(id)?.body.fire(weapon); }
  reload(id: number, seconds: number): void { this.list.get(id)?.body.startReload(seconds); }

  /** `hide` is the player whose eyes the camera is using. */
  update(world: World, poses: readonly Pose[], myTeam: number, hide: number, dt: number): void {
    const ground = (x: number, z: number) => floorAt(world, x, z) ?? 0;
    for (const p of world.players) {
      const f = this.list.get(p.id);
      if (!f) continue;
      const o = poses[p.id];
      // Teammates can overlap, so do not draw one that the camera is inside of.
      const inside = Math.hypot(o.x - poses[hide].x, o.z - poses[hide].z) < 0.6;
      f.body.group.visible = !inside;
      f.body.update({ ...o, vx: p.vx, vz: p.vz, crouch: p.crouch, grounded: p.grounded, alive: p.alive, using: p.using > 0, weapon: Math.max(0, p.guns[p.slot]) }, dt, ground);
      f.shadow.visible = !inside && p.alive;
      f.shadow.position.set(o.x, ground(o.x, o.z) + 0.012, o.z);
      f.mark.visible = p.alive && p.team === myTeam && p.id !== hide;
      f.mark.position.set(o.x, o.y + 2.05 - (BODY.eyeStand - BODY.eyeCrouch) * p.crouch, o.z);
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
