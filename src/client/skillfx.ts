// Everything skills look like: clouds, fires, walls, beams, markers, and the preview while aiming one.
// What hides you on screen is the same size as what hides you in the rules.
import * as THREE from 'three';
import { TICK } from '../sim/rules.ts';
import { SKILL } from '../sim/agents.ts';
import type { SkillKind } from '../sim/agents.ts';
import { aimSpot, aimWall, fly, skillOf, thrown } from '../sim/skills.ts';
import type { Field, Player, World } from '../sim/world.ts';
import type { Pose } from './fighters.ts';

const COLOUR: Partial<Record<SkillKind, string>> = { flash: '#fff3d0', fire: '#ff7a35', radar: '#59e0d8', shock: '#b69cff', sunfall: '#ffc861', smoke: '#7f99a0', barrier: '#4fd0cb' };
const FLAMES = 26, DOTS = 36, PULSES = 6;
const additive = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });

const solid = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });

// Shared by every skill for as long as the page lives, so casting never grows memory.
const shapes = {
  ball: new THREE.SphereGeometry(0.09, 14, 10),
  cloud: new THREE.SphereGeometry(1, 40, 26),
  disc: new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2),
  ring: new THREE.RingGeometry(0.94, 1, 56).rotateX(-Math.PI / 2),
  wave: new THREE.RingGeometry(0.985, 1, 72).rotateX(-Math.PI / 2),
  flame: new THREE.ConeGeometry(0.16, 1, 6, 1, true).translate(0, 0.5, 0),
  beam: new THREE.CylinderGeometry(1, 1, 40, 32, 1, true).translate(0, 20, 0),
  slab: new THREE.BoxGeometry(1, 1, 0.16).translate(0, 0.5, 0),
  puck: new THREE.CylinderGeometry(0.12, 0.17, 0.1, 14).translate(0, 0.05, 0),
};
const time = { value: 0 };
const NOISE = `
  float h3(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }
  float n3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }`;
const cloudMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, uniforms: { t: time },
  vertexShader: 'varying vec3 p; void main(){ p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec3 p; uniform float t; ${NOISE}
    void main(){ float n=n3(p*3.2+vec3(0,-t*.14,t*.08))*.55+n3(p*7.5+vec3(t*.18,0,0))*.3+n3(p*17.-vec3(0,t*.3,0))*.15;
      vec3 c=mix(vec3(.05,.10,.13),vec3(.52,.58,.58),smoothstep(.25,.75,n)*.8+p.y*.2); gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,
});
const slabMat = [0, 1].map((foe) => new THREE.ShaderMaterial({
  uniforms: { t: time, c: { value: new THREE.Color(foe ? '#ea5530' : '#1f9195') } },
  vertexShader: 'varying vec3 w; varying vec2 u; void main(){ u=uv; vec4 q=modelMatrix*vec4(position,1.); w=q.xyz; gl_Position=projectionMatrix*viewMatrix*q; }',
  fragmentShader: `varying vec3 w; varying vec2 u; uniform float t; uniform vec3 c; ${NOISE}
    void main(){ float g=n3(w*vec3(5.,1.6,5.)+vec3(0,-t*1.2,0))*.6+n3(w*13.+vec3(0,-t*2.,0))*.4;
      float rib=smoothstep(.06,.0,abs(fract((w.x+w.z)*1.4)-.5)), e=smoothstep(.985,1.,max(abs(u.x-.5),abs(u.y-.5))*2.);
      gl_FragColor=vec4(mix(c*(.35+.75*g)+c*rib*.35,vec3(1.,.96,.86),e*.8),1.);
      #include <colorspace_fragment>
    }`,
}));
const mats = {
  flame: solid('#ff8a2a', 0.85), scorch: new THREE.MeshBasicMaterial({ color: '#ff5a1c', transparent: true, opacity: 0.42, depthWrite: false }),
  beam: solid('#ffb347', 0.45), core: solid('#fff0c4', 0.85), thin: solid('#ffb347', 0.8),
  ring: solid('#ff8a2a', 0.95), radar: solid('#18a7a2', 0.75), body: new THREE.MeshLambertMaterial({ color: '#f0e6d4' }),
};
const balls = new Map<string, THREE.MeshBasicMaterial>();
const ballMat = (kind: SkillKind) => {
  const c = COLOUR[kind] ?? '#fff';
  if (!balls.has(c)) balls.set(c, new THREE.MeshBasicMaterial({ color: c }));
  return balls.get(c)!;
};

interface View { group: THREE.Group; parts: Record<string, THREE.Object3D>; age: number }
const m4 = new THREE.Matrix4(), v3 = new THREE.Vector3(), quat = new THREE.Quaternion(), scale = new THREE.Vector3();

export class SkillFx {
  readonly group = new THREE.Group();
  private views = new Map<number, View>();
  private pulses = Array.from({ length: PULSES }, () => ({ mesh: new THREE.Mesh(shapes.cloud, additive('#fff', 0)), age: 9, radius: 1, len: 0.5 }));
  private nextPulse = 0;
  private marks: THREE.Sprite[] = [];
  private dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: '#fff3d8' }), DOTS);
  private spot = new THREE.Mesh(shapes.ring, new THREE.MeshBasicMaterial({ color: '#fff3d8', transparent: true, opacity: 0.9, depthWrite: false, depthTest: false }));
  private ghost = new THREE.Mesh(shapes.slab, new THREE.MeshBasicMaterial({ color: '#4fd0cb', transparent: true, opacity: 0.45, depthWrite: false }));
  /** Nested shells around the camera; the outermost is solid, so nothing beyond it can be seen. */
  private murk = [1, 0.86, 0.7, 0.55].map((_, i) => {
    const s = new THREE.Mesh(shapes.cloud, new THREE.MeshBasicMaterial({ color: '#0b161a', transparent: true, opacity: i ? 0.42 : 1, side: THREE.BackSide, depthWrite: false }));
    s.renderOrder = 20 + i; s.visible = false; s.frustumCulled = false;
    return s;
  });

  constructor() {
    this.dots.frustumCulled = false; this.dots.count = 0;
    this.spot.renderOrder = 5;
    this.spot.visible = this.ghost.visible = false;
    for (const p of this.pulses) { p.mesh.visible = false; this.group.add(p.mesh); }
    this.group.add(this.dots, this.spot, this.ghost, ...this.murk);
  }

  clear(): void { for (const v of this.views.values()) this.group.remove(v.group); this.views.clear(); }

  burst(kind: SkillKind, x: number, y: number, z: number): void {
    const size: Partial<Record<SkillKind, [number, number]>> = { flash: [2.2, 0.35], shock: [SKILL.shock.radius, 0.5], sunfall: [SKILL.sunfall.radius * 1.4, 0.6], fire: [1.6, 0.35] };
    const s = size[kind];
    if (!s) return;
    const p = this.pulses[this.nextPulse++ % PULSES];
    p.mesh.position.set(x, y + 0.3, z); p.age = 0; [p.radius, p.len] = s;
    (p.mesh.material as THREE.MeshBasicMaterial).color.set(COLOUR[kind]!);
  }

  private make(f: Field, myTeam: number): View {
    const group = new THREE.Group(), parts: Record<string, THREE.Object3D> = {};
    const add = (name: string, o: THREE.Object3D) => { parts[name] = o; group.add(o); };
    if (f.kind === 'barrier') {
      add('slab', new THREE.Mesh(shapes.slab, slabMat[f.team === myTeam ? 0 : 1]));
      parts.slab.scale.x = Math.max(0.1, Math.hypot(f.bx - f.ax, f.bz - f.az));
      parts.slab.rotation.y = -Math.atan2(f.bz - f.az, f.bx - f.ax);
    } else if (f.kind === 'smoke' || f.kind === 'sunfall') {
      add('ring', new THREE.Mesh(shapes.ring, mats.ring)); parts.ring.position.y = 0.04; parts.ring.scale.setScalar(SKILL[f.kind].radius);
      if (f.kind === 'smoke') { add('live', new THREE.Mesh(shapes.cloud, cloudMat)); parts.live.position.y = 1; }
      else {
        add('thin', new THREE.Mesh(shapes.beam, mats.thin)); parts.thin.scale.set(0.05, 1, 0.05);
        const live = new THREE.Group(), core = new THREE.Mesh(shapes.beam, mats.core), glow = new THREE.Mesh(shapes.disc, mats.beam);
        core.scale.set(0.5, 1, 0.5); glow.position.y = 0.05;
        live.add(new THREE.Mesh(shapes.beam, mats.beam), core, glow); add('live', live);
      }
    } else {
      add('ball', new THREE.Mesh(shapes.ball, ballMat(f.kind)));
      if (f.kind === 'fire') {
        const live = new THREE.Group(), flames = new THREE.InstancedMesh(shapes.flame, mats.flame, FLAMES), scorch = new THREE.Mesh(shapes.disc, mats.scorch);
        scorch.scale.setScalar(SKILL.fire.radius); scorch.position.y = 0.03; flames.frustumCulled = false;
        live.add(scorch, flames); add('live', live);
      }
      if (f.kind === 'radar') {
        const live = new THREE.Group(), ring = new THREE.Mesh(shapes.wave, mats.radar);
        ring.position.y = 0.06; live.add(new THREE.Mesh(shapes.puck, mats.body), ring); add('live', live);
      }
    }
    this.group.add(group);
    return { group, parts, age: 0 };
  }

  /** `armed` is the skill slot being aimed, or 0. `eyes` is the player the camera looks through. */
  update(world: World, poses: readonly Pose[], myTeam: number, eyes: Player, camera: THREE.Camera, armed: number, yaw: number, pitch: number, dt: number): void {
    time.value += dt;
    const here = new Set(world.fields.map((f) => f.id));
    for (const [id, v] of this.views) if (!here.has(id)) { this.group.remove(v.group); (v.parts.live?.children?.[1] as THREE.InstancedMesh | undefined)?.dispose?.(); this.views.delete(id); }
    let fogged = false;
    for (const f of world.fields) {
      let v = this.views.get(f.id);
      if (!v) this.views.set(f.id, (v = this.make(f, myTeam)));
      const { ball, live, ring, thin, slab } = v.parts;
      v.group.position.set(f.x, f.y, f.z);
      if (f.live) v.age += dt;
      if (ball) ball.visible = !f.live;
      if (live) live.visible = f.live;
      if (ring) ring.visible = !f.live;
      if (thin) thin.visible = !f.live;
      if (slab) slab.scale.y = SKILL.barrier.height * Math.min(1, v.age / 0.18 + 0.05);
      if (!f.live) continue;
      if (f.kind === 'smoke') {
        live.scale.setScalar(SKILL.smoke.radius * Math.min(1, 0.4 + v.age * 3));
        fogged ||= Math.hypot(camera.position.x - f.x, camera.position.y - f.y - 1, camera.position.z - f.z) < SKILL.smoke.radius;
      }
      if (f.kind === 'sunfall') { const w = SKILL.sunfall.radius * Math.min(1, v.age * 6) * (1 + 0.03 * Math.sin(time.value * 40)); live.scale.set(w, 1, w); }
      if (f.kind === 'radar') { const k = (v.age * 0.9) % 1; live.children[1].scale.setScalar(SKILL.radar.radius * k); }
      if (f.kind === 'fire') this.burn(live.children[1] as THREE.InstancedMesh, f.id, Math.min(1, f.left * 2, v.age * 4));
    }

    for (const p of this.pulses) {
      p.age += dt;
      const k = p.age / p.len;
      p.mesh.visible = k < 1;
      if (k < 1) { p.mesh.scale.setScalar(p.radius * (1 - (1 - k) ** 3)); (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k); }
    }

    const reach = fogged ? 2 : eyes.alive && eyes.dark > 0 ? SKILL.eclipse.sight : 0;
    this.murk.forEach((s, i) => {
      s.visible = reach > 0;
      if (!reach) return;
      s.position.copy(camera.position); s.scale.setScalar(reach * [1, 0.86, 0.7, 0.55][i]);
      (s.material as THREE.MeshBasicMaterial).color.set(fogged ? '#4a5c62' : '#0b161a');
    });

    this.reveal(world, poses, myTeam);
    this.preview(world, world.players[0], armed, yaw, pitch);
  }

  private burn(mesh: THREE.InstancedMesh, seed: number, strength: number): void {
    for (let i = 0; i < FLAMES; i++) {
      const r = SKILL.fire.radius * Math.sqrt((i + 0.5) / FLAMES) * 0.94, a = i * 2.39996 + seed;
      const tall = strength * (0.5 + 0.45 * Math.sin(time.value * (7 + (i % 5)) + i * 1.7) ** 2);
      mesh.setMatrixAt(i, m4.compose(v3.set(Math.cos(a) * r, 0, Math.sin(a) * r), quat, scale.set(1.3, tall, 1.3)));
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Outlines of enemies a radar has found, drawn over walls. */
  private reveal(world: World, poses: readonly Pose[], myTeam: number): void {
    let n = 0;
    for (const p of world.players) {
      if (!p.alive || p.revealed <= 0 || (p.team === myTeam && p.team >= 0)) continue;
      let s = this.marks[n];
      if (!s) { this.marks.push((s = new THREE.Sprite(outline()))); s.scale.set(0.95, 1.9, 1); s.renderOrder = 40; this.group.add(s); }
      n++;
      s.position.set(poses[p.id].x, poses[p.id].y + 0.88, poses[p.id].z);
    }
    this.marks.forEach((s, i) => { s.visible = i < n; });
  }

  private preview(world: World, me: Player, armed: number, yaw: number, pitch: number): void {
    const s = armed && me.alive ? skillOf(me, armed) : null;
    this.dots.count = 0;
    this.spot.visible = this.ghost.visible = false;
    if (!s) return;
    if (s.aim === 'wall') {
      const w = aimWall(world, me, yaw);
      this.ghost.visible = true;
      this.ghost.position.set((w.ax + w.bx) / 2, w.y, (w.az + w.bz) / 2);
      this.ghost.scale.set(Math.max(0.1, Math.hypot(w.bx - w.ax, w.bz - w.az)), SKILL.barrier.height, 1);
      this.ghost.rotation.y = -Math.atan2(w.bz - w.az, w.bx - w.ax);
      return;
    }
    let at: { x: number; y: number; z: number };
    if (s.aim === 'throw') {
      const o = thrown(me, yaw, pitch), ticks = s.kind === 'flash' ? Math.round(SKILL.flash.fuse / TICK) : 190;
      let n = 0;
      for (let i = 1; i <= ticks && !fly(world.map, o); i++) if (i % 4 === 0 && i > 6 && n < DOTS) this.dots.setMatrixAt(n++, m4.makeTranslation(o.x, o.y, o.z));
      this.dots.count = n; this.dots.instanceMatrix.needsUpdate = true;
      at = o;
    } else at = aimSpot(world, me, yaw, pitch);
    const radius: Partial<Record<SkillKind, number>> = { smoke: SKILL.smoke.radius, sunfall: SKILL.sunfall.radius, fire: SKILL.fire.radius, shock: SKILL.shock.radius, radar: SKILL.radar.radius, flash: 0.3 };
    this.spot.visible = true;
    this.spot.position.set(at.x, at.y + 0.05, at.z);
    this.spot.scale.setScalar(radius[s.kind] ?? 1);
  }
}

let outlineMat: THREE.SpriteMaterial | null = null;
function outline(): THREE.SpriteMaterial {
  if (outlineMat) return outlineMat;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  const body = () => { g.beginPath(); g.arc(64, 44, 26, 0, 7); g.roundRect(30, 78, 68, 84, 22); g.roundRect(36, 160, 24, 84, 10); g.roundRect(68, 160, 24, 84, 10); };
  g.lineWidth = 14; g.strokeStyle = '#ff6238'; body(); g.stroke();
  g.globalCompositeOperation = 'destination-out'; body(); g.fill();
  g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(255,98,56,.28)'; body(); g.fill();
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return (outlineMat = new THREE.SpriteMaterial({ map, depthTest: false, transparent: true }));
}
