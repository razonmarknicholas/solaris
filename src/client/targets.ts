// Practice targets. The pawn silhouette stays inside the hitbox: what you see is what you can hit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BODY } from '../sim/rules.ts';
import type { GameMap } from '../sim/map.ts';
import { KIND, Probe, modelMaterial } from './models.ts';
import { TEAM_COLOURS } from './palette.ts';
import { CASTS } from './shadows.ts';
import type { Player, World } from '../sim/world.ts';

function pawn(): THREE.BufferGeometry {
  const head = BODY.eyeStand + BODY.headAboveEye;
  const paint = (g: THREE.BufferGeometry, kind: number) => {
    const n = g.attributes.position.count, look = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { look[i * 2] = kind; look[i * 2 + 1] = 255; }
    g.setAttribute('look', new THREE.BufferAttribute(look, 2)); g.deleteAttribute('uv');
    return g;
  };
  const lathe = (pts: [number, number][], kind: number) => paint(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 32), kind);
  const { ink, pale, team, steel } = KIND, r = BODY.headRadius;
  return mergeGeometries([
    lathe([[0.001, 0], [0.24, 0], [0.25, 0.015], [0.25, 0.05], [0.22, 0.08], [0.1, 0.1]], ink),
    lathe([[0.075, 0.1], [0.05, 0.12], [0.05, 0.5], [0.075, 0.52]], steel),
    lathe([[0.075, 0.5], [0.16, 0.6], [0.2, 0.76]], pale), lathe([[0.2, 0.76], [0.212, 0.77], [0.226, 0.86], [0.218, 0.87]], team),
    lathe([[0.218, 0.87], [0.25, 1.02], [0.25, 1.1], [0.236, 1.15]], pale), lathe([[0.244, 1.15], [0.236, 1.18], [0.2, 1.235], [0.1, 1.27], [0.06, 1.275]], team),
    lathe([[0.06, 1.27], [0.056, head - r + 0.02]], steel),
    paint(new THREE.SphereGeometry(r - 0.004, 32, 22).translate(0, head, 0), team),
    paint(new THREE.TorusGeometry(r - 0.01, 0.013, 8, 40).rotateX(Math.PI / 2).translate(0, head, 0), ink),
  ])!;
}

interface Pawn { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; probe: Probe; shadow: THREE.Mesh; flash: number; dead: number; born: number; axis: THREE.Vector3 }

export class Targets {
  readonly group = new THREE.Group();
  private pawns = new Map<number, Pawn>();

  constructor(world: World) {
    const shape = pawn();
    const disc = new THREE.CircleGeometry(0.42, 20).rotateX(-Math.PI / 2);
    const shade = new THREE.MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false });
    for (const p of world.players) {
      if (p.kind !== 'target') continue;
      const mesh = new THREE.Mesh(shape, modelMaterial(TEAM_COLOURS[world.map.targets[p.id - 1].moving ? 0 : 1], '#ffffff'));
      mesh.layers.enable(CASTS);
      const shadow = new THREE.Mesh(disc, shade);
      this.group.add(mesh, shadow);
      this.pawns.set(p.id, { mesh, shadow, probe: new Probe(), flash: 0, dead: 0, born: 1, axis: new THREE.Vector3(1, 0, 0) });
    }
  }

  hit(id: number, killed: boolean, dx: number, dz: number): void {
    const p = this.pawns.get(id);
    if (!p) return;
    p.flash = 1;
    if (killed) { p.dead = 1e-6; p.axis.set(dz, 0, -dx).normalize(); }
  }

  respawn(id: number): void {
    const p = this.pawns.get(id);
    if (p) { p.dead = 0; p.born = 0; }
  }

  update(map: GameMap, p: Player, x: number, y: number, z: number, dt: number): void {
    const v = this.pawns.get(p.id);
    if (!v) return;
    v.flash = Math.max(0, v.flash - dt * 9);
    v.mesh.material.uniforms.flash.value = v.flash * 0.5;
    v.probe.update(map, x, y, z, dt); v.mesh.material.uniforms.probe.value.set(v.probe.seen, v.probe.sky);
    v.mesh.position.set(x, y, z);
    v.shadow.position.set(x, y + 0.012, z);
    if (v.dead > 0) {
      v.dead += dt;
      const t = v.dead;
      v.mesh.quaternion.setFromAxisAngle(v.axis, Math.min(1, t / 0.32) ** 2 * 1.5);
      v.mesh.scale.setScalar(Math.max(0.001, 1 - Math.max(0, t - 0.4) / 0.25));
    } else {
      v.born = Math.min(1, v.born + dt * 4);
      const k = v.born - 1;
      v.mesh.quaternion.identity();
      v.mesh.scale.setScalar(Math.max(0.001, 1 + 2.7 * k * k * k + 1.7 * k * k));
    }
    v.mesh.visible = v.shadow.visible = v.mesh.scale.x > 0.01;
  }
}

export function blob(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 8, 32, 32, 32);
  r.addColorStop(0, 'rgba(25,30,35,.6)'); r.addColorStop(1, 'rgba(25,30,35,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
