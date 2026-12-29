// Tracers, sparks and bullet holes. Every pool has a fixed size and is reused, so nothing grows over a long session.
import * as THREE from 'three';

const TRACERS = 16, SPARKS = 160, HOLES = 96;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0), FORWARD = new THREE.Vector3(0, 0, 1);
const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();

export class Effects {
  readonly group = new THREE.Group();
  /** 0..1, set by the graphics quality. */
  density = 1;
  private tracers: { mesh: THREE.Mesh; life: number; from: THREE.Vector3; dir: THREE.Vector3; length: number }[] = [];
  private sparks: THREE.InstancedMesh;
  private bits = Array.from({ length: SPARKS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, size: 0 }));
  private holes: THREE.InstancedMesh;
  private blast = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), new THREE.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  private blastAge = 9;
  private nextTracer = 0; private nextSpark = 0; private nextHole = 0;

  constructor() {
    const beam = new THREE.BoxGeometry(0.014, 0.014, 1), glow = new THREE.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < TRACERS; i++) {
      const mesh = new THREE.Mesh(beam, glow);
      mesh.visible = false;
      this.group.add(mesh);
      this.tracers.push({ mesh, life: 0, from: new THREE.Vector3(), dir: new THREE.Vector3(), length: 0 });
    }
    this.sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), SPARKS);
    this.holes = new THREE.InstancedMesh(new THREE.CircleGeometry(0.022, 9), new THREE.MeshBasicMaterial({ color: '#2a2c2c', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), HOLES);
    for (let i = 0; i < SPARKS; i++) { this.sparks.setMatrixAt(i, ZERO); this.sparks.setColorAt(i, new THREE.Color('#fff')); }
    for (let i = 0; i < HOLES; i++) this.holes.setMatrixAt(i, ZERO);
    this.sparks.frustumCulled = this.holes.frustumCulled = false;
    this.blast.visible = false;
    this.group.add(this.sparks, this.holes, this.blast);
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const t = this.tracers[this.nextTracer++ % TRACERS];
    t.from.copy(from); t.dir.copy(to).sub(from); t.length = t.dir.length(); t.dir.normalize(); t.life = 0;
    t.mesh.quaternion.setFromUnitVectors(FORWARD, t.dir);
    t.mesh.visible = t.length > 2;
  }

  impact(at: THREE.Vector3, normal: THREE.Vector3): void {
    q.setFromUnitVectors(FORWARD, normal);
    this.holes.setMatrixAt(this.nextHole++ % HOLES, m.compose(v.copy(at).addScaledVector(normal, 0.004), q, s.setScalar(0.8 + Math.random() * 0.5)));
    this.holes.instanceMatrix.needsUpdate = true;
    this.burst(at, normal, 6, '#f1dcbf', 2.4);
  }

  burst(at: THREE.Vector3, normal: THREE.Vector3, count: number, color: string, speed: number): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < Math.ceil(count * this.density); i++) {
      const k = this.nextSpark++ % SPARKS, b = this.bits[k];
      b.p.copy(at); b.life = 0.25 + Math.random() * 0.25; b.size = 0.01 + Math.random() * 0.018;
      b.v.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).multiplyScalar(1.6).add(normal).multiplyScalar(speed * (0.4 + Math.random()));
      this.sparks.setColorAt(k, c);
    }
    this.sparks.instanceColor!.needsUpdate = true;
  }

  explode(x: number, z: number): void { this.blast.position.set(x, 0.5, z); this.blastAge = 0; }

  clearHoles(): void {
    for (let i = 0; i < HOLES; i++) this.holes.setMatrixAt(i, ZERO);
    this.holes.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    this.blastAge += dt;
    this.blast.visible = this.blastAge < 1;
    this.blast.scale.setScalar(0.3 + 11 * (1 - (1 - Math.min(1, this.blastAge)) ** 3));
    this.blast.material.opacity = Math.max(0, 0.9 * (1 - this.blastAge));
    for (const t of this.tracers) {
      if (!t.mesh.visible) continue;
      const head = Math.min(t.length, 3 + t.life * 260), tail = Math.max(0.5, head - 7);
      if (tail >= t.length || t.life > 0.4) { t.mesh.visible = false; continue; }
      t.mesh.position.copy(t.from).addScaledVector(t.dir, (head + tail) / 2);
      t.mesh.scale.z = Math.max(0.01, head - tail);
      t.life += dt;
    }
    let moved = false;
    this.bits.forEach((b, i) => {
      if (b.life <= 0) return;
      moved = true;
      b.life -= dt; b.v.y -= 9 * dt; b.p.addScaledVector(b.v, dt);
      this.sparks.setMatrixAt(i, b.life <= 0 ? ZERO : m.makeScale(b.size, b.size, b.size).setPosition(b.p));
    });
    if (moved) this.sparks.instanceMatrix.needsUpdate = true;
  }
}
