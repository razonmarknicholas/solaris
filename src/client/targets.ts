// Practice targets. The pawn silhouette stays inside the hitbox: what you see is what you can hit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BODY } from '../sim/rules.ts';
import type { Player, World } from '../sim/world.ts';

function pawn(accent: THREE.ColorRepresentation): THREE.BufferGeometry {
  const head = BODY.eyeStand + BODY.headAboveEye;
  const paint = (g: THREE.BufferGeometry, color: THREE.ColorRepresentation) => {
    const c = new THREE.Color(color), n = g.attributes.position.count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => c.toArray()[i % 3]), 3));
    return g;
  };
  const lathe = (pts: [number, number][], color: THREE.ColorRepresentation) =>
    paint(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 20), color);
  const ink = '#20343a', bone = '#f3ead9';
  return mergeGeometries([
    lathe([[0, 0], [0.24, 0], [0.25, 0.05], [0.22, 0.1], [0.13, 0.17]], ink),
    lathe([[0.13, 0.17], [0.11, 0.35], [0.14, 0.62], [0.19, 0.78]], bone),
    lathe([[0.19, 0.78], [0.225, 0.88]], accent),
    lathe([[0.225, 0.88], [0.255, 1.04], [0.25, 1.12]], bone),
    lathe([[0.25, 1.12], [0.21, 1.21], [0.1, 1.27]], accent),
    lathe([[0.1, 1.27], [0.085, 1.33]], ink),
    paint(new THREE.SphereGeometry(BODY.headRadius - 0.005, 20, 14).translate(0, head, 0), bone),
    paint(new THREE.TorusGeometry(BODY.headRadius - 0.012, 0.016, 8, 28).rotateX(Math.PI / 2).translate(0, head, 0), accent),
  ])!;
}

interface Pawn { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>; shadow: THREE.Mesh; flash: number; dead: number; born: number; axis: THREE.Vector3 }

export class Targets {
  readonly group = new THREE.Group();
  private pawns = new Map<number, Pawn>();

  constructor(world: World) {
    const still = pawn('#e4502f'), moving = pawn('#1f8a8c');
    const disc = new THREE.CircleGeometry(0.42, 20).rotateX(-Math.PI / 2);
    const shade = new THREE.MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false });
    for (const p of world.players) {
      if (p.kind !== 'target') continue;
      const mesh = new THREE.Mesh(world.map.targets[p.id - 1].moving ? moving : still, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0 }));
      const shadow = new THREE.Mesh(disc, shade);
      this.group.add(mesh, shadow);
      this.pawns.set(p.id, { mesh, shadow, flash: 0, dead: 0, born: 1, axis: new THREE.Vector3(1, 0, 0) });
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

  update(p: Player, x: number, y: number, z: number, dt: number): void {
    const v = this.pawns.get(p.id);
    if (!v) return;
    v.flash = Math.max(0, v.flash - dt * 9);
    v.mesh.material.emissiveIntensity = v.flash * 0.55;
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
