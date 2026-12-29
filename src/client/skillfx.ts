// Everything skills look like: clouds, fires, walls, beams, markers, and the preview while aiming one.
// What hides you on screen is the same size as what hides you in the rules.
import * as THREE from 'three';
import { TICK } from '../sim/rules.ts';
import { SKILL } from '../sim/agents.ts';
import type { SkillKind } from '../sim/agents.ts';
import { aimSpot, aimWall, fly, skillOf, thrown } from '../sim/skills.ts';
import type { Field, Player, World } from '../sim/world.ts';
import type { Pose } from './fighters.ts';

const COLOUR: Partial<Record<SkillKind, string>> = { flash: '#fff3d0', fire: '#ff7a35', radar: '#59e0d8', shock: '#b69cff', sunfall: '#ffc861', smoke: '#9c86ff', barrier: '#4fd0cb' };
const FLAMES = 30, EMBERS = 40, DOTS = 36, PULSES = 6, UP = new THREE.Vector3(0, 1, 0);
const additive = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });

const solid = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });

// Shared by every skill for as long as the page lives, so casting never grows memory.
const shapes = {
  ball: new THREE.SphereGeometry(0.09, 14, 10),
  cloud: new THREE.SphereGeometry(1, 40, 26),
  disc: new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2),
  square: new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
  ring: new THREE.RingGeometry(0.94, 1, 56).rotateX(-Math.PI / 2),
  wave: new THREE.RingGeometry(0.985, 1, 72).rotateX(-Math.PI / 2),
  flame: new THREE.PlaneGeometry(0.34, 1).translate(0, 0.5, 0),
  ember: new THREE.PlaneGeometry(0.03, 0.03),
  wall: new THREE.CylinderGeometry(1, 1, 2.2, 64, 1, true).translate(0, 1.1, 0),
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
/** The smoke dome: slow swirling bands, lit from above, a bright rim, and it breaks apart at the end. */
const cloudMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { t: time, gone: { value: 0 }, deep: { value: new THREE.Color('#24185a') }, lit: { value: new THREE.Color('#8a70e6') }, rim: { value: new THREE.Color('#d9ccff') } },
  vertexShader: `varying vec3 p; varying vec3 n; varying vec3 v;
    void main(){ p=position; n=normalize(normalMatrix*normal); vec4 q=modelViewMatrix*vec4(position,1.); v=-q.xyz; gl_Position=projectionMatrix*q; }`,
  fragmentShader: `varying vec3 p; varying vec3 n; varying vec3 v; uniform float t, gone; uniform vec3 deep, lit, rim; ${NOISE}
    void main(){
      // Swirl: turn the sample point around the up axis by an amount that changes with height and noise.
      float a=atan(p.z,p.x), r=length(p.xz);
      vec3 q=p*2.2; float warp=n3(q+vec3(0,-t*.12,0))*2.;
      float band=sin(a*4.+p.y*5.+warp*1.6-t*.35)*.5+.5;
      float puff=n3(p*3.5+vec3(t*.06,-t*.1,0))*.6+n3(p*8.-vec3(0,t*.2,0))*.4;
      float k=smoothstep(.3,.8,band*.7+puff*.45);
      float sun=clamp(dot(normalize(p),normalize(vec3(.35,.85,.4)))*.5+.5,0.,1.);
      vec3 c=mix(deep,lit,k)*(.35+.85*sun);
      c+=rim*smoothstep(.7,.95,band)*smoothstep(.45,.7,puff)*(.15+.3*sun);
      float f=pow(1.-abs(dot(normalize(n),normalize(v))),3.);
      c=mix(c,rim,f*.45*(.3+.7*sun));
      // Breaking apart: holes open where the noise is low, edged with a glow.
      float d=puff*.8+band*.2, cut=pow(gone,2.2)*.95;
      if(d<cut) discard;
      c+=rim*smoothstep(.08,0.,d-cut)*step(.001,gone)*.9;
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,
});
const hazeMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, uniforms: { t: time, c: { value: new THREE.Color('#8a74d8') } },
  vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 u; uniform float t; uniform vec3 c; ${NOISE}
    void main(){ vec2 d=u-.5; float r=length(d)*2.; float n=n3(vec3(d*6.,t*.2));
      float a=smoothstep(1.,.82,r)*smoothstep(.55,.9,r)*(.45+.4*n); gl_FragColor=vec4(c,a);
      #include <colorspace_fragment>
    }`,
});
const flameMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { t: time },
  vertexShader: 'varying vec2 u; varying float s; void main(){ u=uv; s=float(gl_InstanceID); gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 u; varying float s; uniform float t; ${NOISE}
    void main(){ float h=u.y; float n=n3(vec3(u.x*6.,h*3.-t*4.,s));
      float w=.5*(1.-h*.75)*(.75+.35*n), x=abs(u.x-.5+sin(h*5.+t*6.+s)*.06*h);
      float a=(1.-h)*(.6+.6*n)*smoothstep(w,w*.25,x)*smoothstep(0.,.12,h+.04);
      vec3 c=mix(vec3(1.,.85,.45),vec3(1.,.32,.08),smoothstep(.1,.7,h+n*.2));
      gl_FragColor=vec4(c*a*1.4,a);
    }`,
});
const scorchMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, uniforms: { t: time, k: { value: 1 } },
  vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 u; uniform float t; ${NOISE}
    void main(){ vec2 d=u-.5; float r=length(d)*2.; float n=n3(vec3(d*9.,t*.6))*.6+n3(vec3(d*22.,t*1.3))*.4;
      float crack=smoothstep(.62,.7,n); float edge=smoothstep(1.,.9,r);
      vec3 c=mix(vec3(.22,.06,.02),vec3(1.,.45,.12),crack)+vec3(1.,.8,.4)*smoothstep(.8,.95,n)*.6;
      gl_FragColor=vec4(c,edge*(.55+crack*.45));
      #include <colorspace_fragment>
    }`,
});
const beamMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { t: time },
  vertexShader: 'varying vec2 u; varying vec3 n; varying vec3 v; void main(){ u=uv; n=normalize(normalMatrix*normal); vec4 q=modelViewMatrix*vec4(position,1.); v=-q.xyz; gl_Position=projectionMatrix*q; }',
  fragmentShader: `varying vec2 u; varying vec3 n; varying vec3 v; uniform float t; ${NOISE}
    void main(){ float f=abs(dot(normalize(n),normalize(v))); float s=n3(vec3(u.x*14.,u.y*40.-t*9.,0.));
      float a=(pow(f,2.)*.35+s*.18)*smoothstep(1.,.6,u.y);
      gl_FragColor=vec4(mix(vec3(1.,.55,.15),vec3(1.,.95,.75),f*f)*a,a);
    }`,
});
const scanMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { k: { value: 0 } },
  vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 u; uniform float k;
    void main(){ float a=(1.-u.y)*(1.-u.y)*(1.-k)*.6*(.7+.3*step(.5,fract(u.x*60.))); gl_FragColor=vec4(vec3(.35,.95,.9)*a,a); }`,
});
const slabMat = [0, 1].map((foe) => new THREE.ShaderMaterial({
  uniforms: { t: time, c: { value: new THREE.Color(foe ? '#ea5530' : '#1f9195') } },
  vertexShader: 'varying vec3 w; varying vec2 u; void main(){ u=uv; vec4 q=modelMatrix*vec4(position,1.); w=q.xyz; gl_Position=projectionMatrix*viewMatrix*q; }',
  fragmentShader: `varying vec3 w; varying vec2 u; uniform float t; uniform vec3 c; ${NOISE}
    float hex(vec2 q){ vec2 r=vec2(1.,1.732), h=r*.5; vec2 a=mod(q,r)-h, b=mod(q-h,r)-h; vec2 g=abs(dot(a,a)<dot(b,b)?a:b);
      return max(dot(g,vec2(.5,.866)),g.x); }
    void main(){ float g=n3(w*vec3(5.,1.6,5.)+vec3(0,-t*1.2,0))*.6+n3(w*13.+vec3(0,-t*2.,0))*.4;
      float h=hex(vec2(w.x+w.z,w.y)*2.6); float cell=smoothstep(.42,.49,h);
      float scan=smoothstep(.06,0.,abs(fract(w.y*.35-t*.25)-.5)), e=smoothstep(.975,1.,max(abs(u.x-.5),abs(u.y-.5))*2.);
      vec3 base=c*(.22+.4*g)+mix(c,vec3(1.),.35)*cell*.8+vec3(1.,.96,.86)*scan*.2;
      gl_FragColor=vec4(mix(base,vec3(1.,.96,.86),e*.85),1.);
      #include <colorspace_fragment>
    }`,
}));
const mats = {
  flame: solid('#ff8a2a', 0.85), scorch: new THREE.MeshBasicMaterial({ color: '#ff5a1c', transparent: true, opacity: 0.42, depthWrite: false }),
  beam: solid('#ffb347', 0.22), core: solid('#fff0c4', 0.85), thin: solid('#ffb347', 0.8),
  ring: solid('#ff8a2a', 0.95), radar: solid('#18a7a2', 0.75), ember: additive('#ffb055', 1), body: new THREE.MeshLambertMaterial({ color: '#f0e6d4' }),
};
const balls = new Map<string, THREE.MeshBasicMaterial>();
const ballMat = (kind: SkillKind) => {
  const c = COLOUR[kind] ?? '#fff';
  if (!balls.has(c)) balls.set(c, new THREE.MeshBasicMaterial({ color: c }));
  return balls.get(c)!;
};

interface View { group: THREE.Group; parts: Record<string, THREE.Object3D>; age: number; own: THREE.Material[]; disposable: { dispose(): void }[] }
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

  clear(): void { for (const v of this.views.values()) this.drop(v); this.views.clear(); }

  burst(kind: SkillKind, x: number, y: number, z: number): void {
    const size: Partial<Record<SkillKind, [number, number]>> = { smoke: [SKILL.smoke.radius * 1.15, 0.45], flash: [2.2, 0.35], shock: [SKILL.shock.radius, 0.5], sunfall: [SKILL.sunfall.radius * 1.4, 0.6], fire: [1.6, 0.35] };
    const s = size[kind];
    if (!s) return;
    const p = this.pulses[this.nextPulse++ % PULSES];
    p.mesh.position.set(x, y + 0.3, z); p.age = 0; [p.radius, p.len] = s;
    (p.mesh.material as THREE.MeshBasicMaterial).color.set(COLOUR[kind]!);
  }

  private make(f: Field, myTeam: number): View {
    const group = new THREE.Group(), parts: Record<string, THREE.Object3D> = {};
    const add = (name: string, o: THREE.Object3D) => { parts[name] = o; group.add(o); };
    const own: THREE.Material[] = [], disposable: { dispose(): void }[] = [];
    if (f.kind === 'barrier') {
      add('slab', new THREE.Mesh(shapes.slab, slabMat[f.team === myTeam ? 0 : 1]));
      parts.slab.scale.x = Math.max(0.1, Math.hypot(f.bx - f.ax, f.bz - f.az));
      parts.slab.rotation.y = -Math.atan2(f.bz - f.az, f.bx - f.ax);
    } else if (f.kind === 'smoke' || f.kind === 'sunfall') {
      add('ring', new THREE.Mesh(shapes.ring, mats.ring)); parts.ring.position.y = 0.04; parts.ring.scale.setScalar(SKILL[f.kind].radius);
      if (f.kind === 'smoke') {
        const live = new THREE.Group(), m = cloudMat.clone();
        m.uniforms.t = time; own.push(m);
        const dome = new THREE.Mesh(shapes.cloud, m), haze = new THREE.Mesh(shapes.square, hazeMat);
        dome.position.y = 1; haze.scale.setScalar(SKILL.smoke.radius * 1.25); haze.position.y = 0.06;
        live.add(dome, haze); add('live', live); parts.dome = dome;
      } else {
        add('thin', new THREE.Mesh(shapes.beam, mats.thin)); parts.thin.scale.set(0.05, 1, 0.05);
        const live = new THREE.Group(), core = new THREE.Mesh(shapes.beam, beamMat), glow = new THREE.Mesh(shapes.disc, mats.beam), outer = new THREE.Mesh(shapes.beam, beamMat);
        core.scale.set(0.4, 1, 0.4); glow.position.y = 0.05;
        const burn = new THREE.Mesh(shapes.square, scorchMat); burn.position.y = 0.04; burn.scale.setScalar(1.15);
        live.add(outer, core, glow, burn); add('live', live);
      }
    } else {
      add('ball', new THREE.Mesh(shapes.ball, ballMat(f.kind)));
      if (f.kind === 'fire') {
        const live = new THREE.Group(), flames = new THREE.InstancedMesh(shapes.flame, flameMat, FLAMES), scorch = new THREE.Mesh(shapes.square, scorchMat);
        const embers = new THREE.InstancedMesh(shapes.ember, mats.ember, EMBERS);
        scorch.scale.setScalar(SKILL.fire.radius); scorch.position.y = 0.03; flames.frustumCulled = embers.frustumCulled = false;
        live.add(scorch, flames, embers); add('live', live); parts.flames = flames; parts.embers = embers;
        disposable.push(flames, embers);
      }
      if (f.kind === 'radar') {
        const live = new THREE.Group(), ring = new THREE.Mesh(shapes.wave, mats.radar), m = scanMat.clone(), wall = new THREE.Mesh(shapes.wall, m);
        own.push(m);
        ring.position.y = 0.06; live.add(new THREE.Mesh(shapes.puck, mats.body), ring, wall); add('live', live); parts.wave = ring; parts.wall = wall;
      }
    }
    this.group.add(group);
    return { group, parts, age: 0, own, disposable };
  }

  /** `armed` is the skill slot being aimed, or 0. `eyes` is the player the camera looks through. */
  update(world: World, poses: readonly Pose[], myTeam: number, eyes: Player, camera: THREE.Camera, armed: number, yaw: number, pitch: number, dt: number): void {
    time.value += dt;
    const here = new Set(world.fields.map((f) => f.id));
    for (const [id, v] of this.views) if (!here.has(id)) { this.drop(v); this.views.delete(id); }
    const face = Math.atan2(camera.position.x, camera.position.z);
    let fogged = false;
    for (const f of world.fields) {
      let v = this.views.get(f.id);
      if (!v) this.views.set(f.id, (v = this.make(f, myTeam)));
      const { ball, live, ring, thin, slab } = v.parts;
      v.group.position.set(f.x, f.y, f.z);
      if (f.live && v.age === 0 && f.kind === 'smoke') this.burst('smoke', f.x, f.y + 0.4, f.z);
      if (f.live) v.age += dt;
      if (ball) ball.visible = !f.live;
      if (live) live.visible = f.live;
      if (ring) ring.visible = !f.live;
      if (thin) thin.visible = !f.live;
      if (slab) { const e = Math.min(1, v.age / 0.28); slab.scale.y = SKILL.barrier.height * Math.max(0.05, 1 + 2.2 * (e - 1) ** 3 + 1.2 * (e - 1) ** 2); }
      if (!f.live) continue;
      if (f.kind === 'smoke') {
        // Pops out of the canister, overshoots a little, settles; breaks apart in its last second.
        const e = Math.min(1, v.age / 0.5), pop = 0.12 + 0.88 * (1 + 2.6 * (e - 1) ** 3 + 1.6 * (e - 1) ** 2);
        const gone = Math.max(0, 1 - f.left / 1.1);
        live.scale.setScalar(Math.max(0.05, pop * (1 - gone * 0.08)));
        v.parts.dome.scale.setScalar(SKILL.smoke.radius);
        ((v.parts.dome as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.gone.value = gone;
        fogged ||= gone < 0.6 && Math.hypot(camera.position.x - f.x, camera.position.y - f.y - 1, camera.position.z - f.z) < SKILL.smoke.radius * pop;
      }
      if (f.kind === 'sunfall') { const w = SKILL.sunfall.radius * Math.min(1, v.age * 6) * (1 + 0.03 * Math.sin(time.value * 40)); live.scale.set(w, 1, w); }
      if (f.kind === 'radar') {
        const k = (v.age * 0.9) % 1;
        v.parts.wave.scale.setScalar(SKILL.radar.radius * k);
        v.parts.wall.scale.set(SKILL.radar.radius * k, 1, SKILL.radar.radius * k);
        ((v.parts.wall as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.k.value = k;
      }
      if (f.kind === 'fire') this.burn(v.parts.flames as THREE.InstancedMesh, v.parts.embers as THREE.InstancedMesh, f.id, Math.min(1, f.left * 2, v.age * 4), face - Math.atan2(f.x, f.z));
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
      (s.material as THREE.MeshBasicMaterial).color.set(fogged ? '#3a2d62' : '#0b161a');
    });

    this.reveal(world, poses, myTeam);
    this.preview(world, world.players[0], armed, yaw, pitch);
  }

  private drop(v: View): void {
    this.group.remove(v.group);
    for (const m of v.own) m.dispose();
    for (const d of v.disposable) d.dispose();
  }

  /** Tongues of flame turned to face the camera, and sparks rising off them. */
  private burn(mesh: THREE.InstancedMesh, embers: THREE.InstancedMesh, seed: number, strength: number, turn: number): void {
    quat.setFromAxisAngle(UP, turn);
    for (let i = 0; i < FLAMES; i++) {
      const r = SKILL.fire.radius * Math.sqrt((i + 0.5) / FLAMES) * 0.92, a = i * 2.39996 + seed;
      const tall = strength * (0.55 + 0.6 * Math.sin(time.value * (5 + (i % 5)) + i * 1.7) ** 2) * (1.1 - r / SKILL.fire.radius * 0.45);
      mesh.setMatrixAt(i, m4.compose(v3.set(Math.cos(a) * r, 0, Math.sin(a) * r), quat, scale.set(1 + (i % 3) * 0.25, tall, 1)));
    }
    mesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < EMBERS; i++) {
      const life = (time.value * (0.5 + (i % 7) * 0.07) + i * 0.618) % 1, a = i * 2.39996 + seed * 3, r = SKILL.fire.radius * Math.sqrt(((i * 37) % EMBERS + 0.5) / EMBERS) * 0.9;
      const s = strength * (1 - life) * (0.6 + (i % 3) * 0.3);
      embers.setMatrixAt(i, m4.compose(v3.set(Math.cos(a) * r + Math.sin(life * 9 + i) * 0.15, life * 2.4, Math.sin(a) * r), quat, scale.set(s, s, s)));
    }
    embers.instanceMatrix.needsUpdate = true;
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
