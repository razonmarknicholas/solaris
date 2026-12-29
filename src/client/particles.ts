// Glowing particles for skills: soft dots, star flares and rings, all camera-facing and added on top of the scene.
// One fixed pool per system, reused forever, so casting never grows memory.
import * as THREE from 'three';

export const SOFT = 0, STAR = 1, RING = 2, STREAK = 3;

export interface Emit {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  life: number;
  size: number; grow?: number;
  color: THREE.ColorRepresentation; alpha?: number;
  drag?: number; gravity?: number;
  shape?: number; spin?: number;
}

const VERT = `
  attribute vec3 iPos; attribute vec4 iCol; attribute vec3 iMisc; // size, shape, spin
  varying vec2 u; varying vec4 c; varying float shape;
  void main(){
    u=uv; c=iCol; shape=iMisc.y;
    vec4 mv=modelViewMatrix*vec4(iPos,1.);
    float s=sin(iMisc.z), k=cos(iMisc.z);
    vec2 q=vec2(position.x*k-position.y*s, position.x*s+position.y*k);
    mv.xy+=q*iMisc.x;
    gl_Position=projectionMatrix*mv;
  }`;
const FRAG = `
  varying vec2 u; varying vec4 c; varying float shape;
  void main(){
    vec2 d=(u-.5)*2.; float r=length(d), a;
    if(shape<.5){ a=smoothstep(1.,0.,r); a*=a; }
    else if(shape<1.5){ float ang=atan(d.y,d.x); float rays=pow(abs(cos(ang*3.)),24.)+pow(abs(cos(ang*3.+.52)),40.)*.6;
      a=smoothstep(.4,0.,r)+rays*smoothstep(1.,.05,r)*.9+smoothstep(1.,0.,r)*.25; }
    else if(shape<2.5){ a=smoothstep(.14,0.,abs(r-.82))+smoothstep(.9,.5,r)*.12; }
    else { a=smoothstep(1.,0.,abs(d.y)*6.+abs(d.x)*abs(d.x)*.9); }
    if(a<.003) discard;
    gl_FragColor=vec4(c.rgb,c.a*a);
  }`;

export class Particles {
  readonly mesh: THREE.Mesh;
  private n: number;
  private pos: Float32Array; private col: Float32Array; private misc: Float32Array;
  private v: Float32Array; private life: Float32Array; private max: Float32Array;
  private size: Float32Array; private grow: Float32Array; private alpha: Float32Array; private drag: Float32Array; private grav: Float32Array; private spinV: Float32Array;
  private next = 0; private live = 0;
  private colour = new THREE.Color();
  /** 0..1, set by the graphics quality: fewer particles on slow phones. */
  density = 1;

  constructor(count: number, depthTest = true) {
    this.n = count;
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index; g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv);
    this.pos = new Float32Array(count * 3); this.col = new Float32Array(count * 4); this.misc = new Float32Array(count * 3);
    g.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iCol', new THREE.InstancedBufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iMisc', new THREE.InstancedBufferAttribute(this.misc, 3).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    this.v = new Float32Array(count * 3); this.life = new Float32Array(count); this.max = new Float32Array(count);
    this.size = new Float32Array(count); this.grow = new Float32Array(count); this.alpha = new Float32Array(count);
    this.drag = new Float32Array(count); this.grav = new Float32Array(count); this.spinV = new Float32Array(count);
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest, blending: THREE.AdditiveBlending });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 30;
  }

  /** Thin a burst on slow devices; `count` is what High graphics shows. */
  many(count: number): number { return Math.max(1, Math.round(count * this.density)); }

  emit(e: Emit): void {
    const i = this.next++ % this.n;
    if (this.next >= this.n * 1000) this.next = 0;
    this.pos[i * 3] = e.x; this.pos[i * 3 + 1] = e.y; this.pos[i * 3 + 2] = e.z;
    this.v[i * 3] = e.vx ?? 0; this.v[i * 3 + 1] = e.vy ?? 0; this.v[i * 3 + 2] = e.vz ?? 0;
    this.life[i] = this.max[i] = e.life;
    this.size[i] = e.size; this.grow[i] = e.grow ?? 1;
    this.colour.set(e.color);
    this.col[i * 4] = this.colour.r; this.col[i * 4 + 1] = this.colour.g; this.col[i * 4 + 2] = this.colour.b;
    this.alpha[i] = e.alpha ?? 1;
    this.drag[i] = e.drag ?? 0; this.grav[i] = e.gravity ?? 0;
    this.misc[i * 3 + 1] = e.shape ?? SOFT; this.misc[i * 3 + 2] = Math.random() * 6.28; this.spinV[i] = e.spin ?? 0;
    this.live = Math.max(this.live, i + 1);
  }

  /** Many particles flying out from one point. */
  spray(x: number, y: number, z: number, count: number, speed: number, base: Omit<Emit, 'x' | 'y' | 'z'>, up = 0): void {
    for (let i = 0, k = this.many(count); i < k; i++) {
      const a = Math.random() * 6.283, b = Math.acos(Math.random() * 2 - 1), s = speed * (0.35 + Math.random() * 0.65);
      this.emit({ ...base, x, y, z, vx: Math.sin(b) * Math.cos(a) * s, vy: Math.abs(Math.cos(b)) * s * (up ? 1 : Math.sign(Math.random() - 0.3)) + up, vz: Math.sin(b) * Math.sin(a) * s, life: base.life * (0.6 + Math.random() * 0.6) });
    }
  }

  /** A flat ring of particles on the ground, moving outwards. */
  ring(x: number, y: number, z: number, count: number, radius: number, speed: number, base: Omit<Emit, 'x' | 'y' | 'z'>): void {
    for (let i = 0, k = this.many(count); i < k; i++) {
      const a = (i / k) * 6.283 + Math.random() * 0.2;
      this.emit({ ...base, x: x + Math.cos(a) * radius, y, z: z + Math.sin(a) * radius, vx: Math.cos(a) * speed, vz: Math.sin(a) * speed, vy: base.vy ?? 0 });
    }
  }

  clear(): void { this.life.fill(0); this.live = 0; this.next = 0; (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = 0; }

  update(dt: number): void {
    const g = this.mesh.geometry as THREE.InstancedBufferGeometry;
    let top = 0;
    for (let i = 0; i < this.live; i++) {
      if (this.life[i] <= 0) { this.col[i * 4 + 3] = 0; continue; }
      top = i + 1;
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.max[i]), drag = Math.max(0, 1 - this.drag[i] * dt);
      this.v[i * 3] *= drag; this.v[i * 3 + 1] = this.v[i * 3 + 1] * drag - this.grav[i] * dt; this.v[i * 3 + 2] *= drag;
      this.pos[i * 3] += this.v[i * 3] * dt; this.pos[i * 3 + 1] += this.v[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      // Fade in fast, fade out slowly.
      this.col[i * 4 + 3] = this.alpha[i] * Math.min(1, (1 - k) * 12) * Math.sqrt(k);
      this.misc[i * 3] = this.size[i] * (1 + (this.grow[i] - 1) * (1 - k));
      this.misc[i * 3 + 2] += this.spinV[i] * dt;
    }
    this.live = top;
    g.instanceCount = top;
    for (const name of ['iPos', 'iCol', 'iMisc']) (g.attributes[name] as THREE.InstancedBufferAttribute).needsUpdate = true;
  }
}
